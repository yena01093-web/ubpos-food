import { NextRequest, NextResponse } from 'next/server';
import { Pool, PoolClient } from 'pg';
import { createHash, randomBytes } from 'crypto';
import { requireAuth, requireStoreAccess } from '@/lib/auth';

// Deliberately isolated from existing payment and order routes.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const SLUG = 'supercrispy-jc';
const MINUTES = [10, 15, 20, 30, 40, 60];
let pool: Pool | undefined;
const reply = (data: unknown, status = 200) => NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message: string, status: number) => reply({ ok: false, message }, status);
function config() {
  const url = process.env.SHUK_ADMIN_V2_TEST_DB_URL;
  const cutover = process.env.SHUK_ADMIN_V2_TEST_START;
  if (process.env.VERCEL_ENV === 'production' || process.env.SHUK_ADMIN_V2_TEST_ENABLED !== 'true' || !url || !cutover || !Number.isFinite(Date.parse(cutover))) return null;
  // Never falls back to DATABASE_URL. Use an isolated database, NOT the live DB.
  if (!pool) pool = new Pool({ connectionString: url, max: 3, connectionTimeoutMillis: 5000 });
  return { pool, cutover: new Date(cutover).toISOString() };
}

type Row = { id: string; order_number: string; type: string; status: string; payment_status: string; total_price: number; created_at: string; request_note: string|null; paid_at: string|null; accepted_at: string|null; due_at: string|null; workflow_stage: string|null; notification_state: string|null; notification_event: string|null };
function stage(o: Row, cutover: string) {
  if (['completed','cancelled'].includes(o.status)) return 'history';
  if (o.payment_status === 'unpaid') return 'unpaid';
  if (o.payment_status !== 'paid' || !o.paid_at || !Number.isFinite(Date.parse(o.paid_at))) return 'review';
  if (o.type !== 'takeout') return 'review';
  if (o.workflow_stage === 'cooking' && o.status === 'cooking') return 'cooking';
  if (o.workflow_stage === 'ready' && o.status === 'ready') return 'ready';
  if (o.workflow_stage) return 'review';
  if (Date.parse(o.paid_at) < Date.parse(cutover)) return 'review';
  return o.status === 'accepted' ? 'new' : 'review';
}
// Payment status is read, never written. Use successful approval log time, not cart creation time.
const select = `SELECT o.id::text, o.order_number, o.type, o.status, o.payment_status, o.total_price, o.created_at, o.request_note,
  (SELECT MAX((to_jsonb(p)->>'created_at')::timestamptz) FROM payment_logs p WHERE p.order_id=o.id AND p.action='approve' AND p.is_success=true) AS paid_at,
  w.accepted_at,w.due_at,w.stage AS workflow_stage,
  (SELECT n.state FROM shuk_admin_v2_notifications n WHERE n.order_id=o.id ORDER BY n.created_at DESC LIMIT 1) AS notification_state,
  (SELECT n.event FROM shuk_admin_v2_notifications n WHERE n.order_id=o.id ORDER BY n.created_at DESC LIMIT 1) AS notification_event
  FROM orders o LEFT JOIN shuk_admin_v2_workflow w ON w.order_id=o.id`;
async function storeId(db: Pool | PoolClient) {
  const q=await db.query<{id:string}>('SELECT id::text FROM stores WHERE slug=$1',[SLUG]);
  return q.rows[0]?.id;
}
export async function GET(req: NextRequest) {
  const c=config(); if(!c)return fail('격리 테스트 환경에서만 사용할 수 있습니다.',503);
  const {auth,error}=requireAuth(req); if(error)return error;
  try {
    const id=await storeId(c.pool); if(!id||!requireStoreAccess(auth!,id))return fail('가맹점 권한이 없습니다.',403);
    const q=await c.pool.query<Row>(`${select} WHERE o.store_id=$1 AND (o.created_at >= date_trunc('day',now() AT TIME ZONE 'Asia/Seoul') AT TIME ZONE 'Asia/Seoul' OR (o.status NOT IN ('completed','cancelled') AND o.payment_status='paid')) ORDER BY CASE WHEN o.payment_status='paid' AND o.status NOT IN ('completed','cancelled') THEN 0 ELSE 1 END,o.created_at DESC LIMIT 501`,[id]);
    if(q.rows.length>500)return fail('주문 조회 한도 초과: 누락 방지를 위해 테스트를 중단합니다.',409);
    const ids=q.rows.map(o=>o.id);
    const items=ids.length?(await c.pool.query('SELECT order_id::text,menu_name,quantity,selected_options FROM order_items WHERE order_id=ANY($1::uuid[])',[ids])).rows:[];
    const by=new Map<string,typeof items>(); for(const item of items) {const list=by.get(item.order_id)||[];list.push(item);by.set(item.order_id,list);}
    return reply({ok:true,data:{orders:q.rows.map(o=>({...o,stage:stage(o,c.cutover),items:by.get(o.id)||[]}))}});
  } catch { return fail('테스트 DB 조회 실패: 스키마와 설정을 확인하세요.',500); }
}
export async function POST(req: NextRequest) {
  const c=config();if(!c)return fail('격리 테스트 환경에서만 사용할 수 있습니다.',503);
  const {auth,error}=requireAuth(req);if(error)return error;
  let client:PoolClient|undefined;
  try {
    const {orderId,action,minutes}=await req.json();
    if(typeof orderId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)||!['accept','ready','complete','customer_link'].includes(action)||(action==='accept'&&!MINUTES.includes(minutes)))return fail('잘못된 요청입니다.',400);
    const id=await storeId(c.pool);if(!id||!requireStoreAccess(auth!,id))return fail('가맹점 권한이 없습니다.',403);
    client=await c.pool.connect();await client.query('BEGIN');
    const locked=await client.query('SELECT id FROM orders WHERE id=$1 AND store_id=$2 FOR UPDATE',[orderId,id]);
    if(!locked.rowCount){await client.query('ROLLBACK');return fail('주문을 찾을 수 없습니다.',404);}
    const r=await client.query<Row>(`${select} WHERE o.id=$1 AND o.store_id=$2`,[orderId,id]);
    const o=r.rows[0];const current=stage(o,c.cutover);
    if(action==='customer_link'){
      if(o.payment_status!=='paid'||!['new','cooking','ready'].includes(current)){await client.query('ROLLBACK');return fail('활성 결제 승인 주문만 고객 테스트 링크를 발급합니다.',409);}
      const token=randomBytes(32).toString('hex');
      const hash=createHash('sha256').update(token).digest('hex');
      await client.query(`INSERT INTO shuk_admin_v2_customer(order_id,token_hash) VALUES($1,$2)
        ON CONFLICT(order_id) DO UPDATE SET token_hash=EXCLUDED.token_hash`,[orderId,hash]);
      await client.query('COMMIT');
      return reply({ok:true,data:{token}});
    }
    if(o.payment_status!=='paid'||({accept:'new',ready:'cooking',complete:'ready'} as Record<string,string>)[action]!==current){await client.query('ROLLBACK');return fail('결제 또는 주문 상태가 바뀌었습니다. 새로고침 후 확인하세요.',409);}
    const next=action==='accept'?'cooking':action==='ready'?'ready':'completed';
    if(action==='accept'){
      await client.query(`INSERT INTO shuk_admin_v2_workflow(order_id,stage,accepted_at,due_at,updated_by) VALUES($1,'cooking',now(),now()+$2::int*interval '1 minute',$3)`,[orderId,minutes,auth!.userId]);
    }else{
      await client.query('UPDATE shuk_admin_v2_workflow SET stage=$2,updated_at=now(),updated_by=$3 WHERE order_id=$1',[orderId,next,auth!.userId]);
    }
    const updated=await client.query('UPDATE orders SET status=$2 WHERE id=$1 AND store_id=$3 AND payment_status=\'paid\' AND status=$4',[orderId,next,id,o.status]);
    if(updated.rowCount!==1)throw Error('Concurrent order change');
    await client.query('INSERT INTO shuk_admin_v2_events(order_id,action,actor_id) VALUES($1,$2,$3)',[orderId,action,auth!.userId]);
    if(action==='accept'||action==='ready'){
      const recipient=(await client.query('SELECT phone_registered FROM shuk_admin_v2_customer WHERE order_id=$1',[orderId])).rows[0];
      const message=action==='accept' ? '주문이 접수되었습니다. 예상 수령시간을 확인해 주세요.' : '포장이 완료되었습니다. 주문번호를 보여주고 수령해 주세요.';
      await client.query(`INSERT INTO shuk_admin_v2_notifications(order_id,event,state,message) VALUES($1,$2,$3,$4) ON CONFLICT(order_id,event) DO NOTHING`,[orderId,action,recipient?.phone_registered?'simulated':'no_recipient',message]);
    }
    const fresh=(await client.query<Row>(`${select} WHERE o.id=$1 AND o.store_id=$2`,[orderId,id])).rows[0];
    await client.query('COMMIT');
    return reply({ok:true,data:{order:{...fresh,stage:stage(fresh,c.cutover)}}});
  }catch{if(client)try{await client.query('ROLLBACK');}catch{}return fail('테스트 주문 처리 실패. 새로고침 후 상태를 확인하세요.',500);}finally{client?.release();}
}
