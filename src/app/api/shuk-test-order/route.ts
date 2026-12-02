import { NextRequest, NextResponse } from 'next/server';
import { randomUUID, randomBytes, createHash } from 'crypto';
import { requireAuth, requireStoreAccess } from '@/lib/auth';
import { getShukTestDb } from '@/lib/shukTestDb';
import type { PoolClient } from 'pg';
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const reply = (data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const fail = (message:string,status:number)=>reply({ok:false,message},status);
// Only authorized staff can create synthetic fixtures in the dedicated preview DB.
// Never calls the live order API, payment provider, or external messaging services.
export async function POST(req:NextRequest) {
  if(process.env.VERCEL_ENV!=='preview'||process.env.VERCEL_GIT_COMMIT_REF!=='supercrispy-admin-v2')return fail('테스트 환경 전용입니다.',404);
  const {auth,error}=requireAuth(req); if(error)return error;
  const c=await getShukTestDb(); if(!c)return fail('격리 테스트 DB 연결 필요',503);
  let client:PoolClient|undefined;
  try {
    const b=await req.json();
    if(!b||typeof b.optIn!=='boolean'||(b.optIn?b.phone!=='01000000000':b.phone!=null))return fail('가상 번호 010-0000-0000만 허용되며 알림 미신청 시 번호를 보내면 안 됩니다.',400);
    client=await c.pool.connect();await client.query('BEGIN');
    const s=(await client.query<{id:string}>("SELECT id::text FROM public.stores WHERE slug='supercrispy-jc'")).rows[0];
    if(!s||!requireStoreAccess(auth!,s.id)){await client.query('ROLLBACK');return fail('가맹점 권한 없음',403);}
    await client.query("SELECT pg_advisory_xact_lock(hashtext('shuk-v2-synthetic-order'))");
    const n=await client.query<{seq:number,count:number}>("SELECT COALESCE(MAX(CASE WHEN order_number ~ '^#[0-9]{4}$' THEN substring(order_number FROM 2)::int END),9000) AS seq, count(*)::int AS count FROM public.orders WHERE store_id=$1",[s.id]);
    if(n.rows[0].count>=100||n.rows[0].seq>=9999){await client.query('ROLLBACK');return fail('테스트 주문 한도입니다.',409);}
    const id=randomUUID(),num='#'+String(n.rows[0].seq+1).padStart(4,'0');
    const token=randomBytes(32).toString('hex'),hash=createHash('sha256').update(token).digest('hex');
    await client.query("INSERT INTO public.orders(id,store_id,order_number,type,status,payment_status,total_price,request_note) VALUES($1,$2,$3,'takeout','accepted','paid',9900,'가상 결제 승인 — 실제 결제 없음')",[id,s.id,num]);
    await client.query("INSERT INTO public.order_items(order_id,menu_name,quantity) VALUES($1,'테스트 치킨',1)",[id]);
    await client.query("INSERT INTO public.payment_logs(order_id,action,is_success) VALUES($1,'approve',true)",[id]);
    await client.query("INSERT INTO public.shuk_admin_v2_customer(order_id,token_hash,phone_registered) VALUES($1,$2,$3)",[id,hash,b.optIn]);
    await client.query('COMMIT');
    return reply({ok:true,data:{orderNumber:num,customerPath:'/shuk-customer-v2.html#'+token,simulated:true}},201);
  }catch{if(client)try{await client.query('ROLLBACK');}catch{}return fail('가상 주문 생성 실패',500);}finally{client?.release();}
}
