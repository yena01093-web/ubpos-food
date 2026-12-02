import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { Pool } from 'pg';
export const runtime='nodejs';
export const dynamic='force-dynamic';
let pool:Pool|undefined;
function db(){const url=process.env.SHUK_ADMIN_V2_TEST_DB_URL;const start=process.env.SHUK_ADMIN_V2_TEST_START;
 if(process.env.VERCEL_ENV==='production'||process.env.SHUK_ADMIN_V2_TEST_ENABLED!=='true'||!url||!start||!Number.isFinite(Date.parse(start)))return null;
 return pool??(pool=new Pool({connectionString:url,max:3,connectionTimeoutMillis:5000}));}
const reply=(data:unknown,status=200)=>NextResponse.json(data,{status,headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
const fail=(message:string,status:number)=>reply({ok:false,message},status);
function hash(req:NextRequest){const t=req.headers.get('authorization')?.replace(/^Bearer /,'')??'';return /^[a-f0-9]{64}$/.test(t)?createHash('sha256').update(t).digest('hex'):null;}
export async function GET(req:NextRequest){const p=db();if(!p)return fail('격리 테스트 환경에서만 사용 가능합니다.',503);const h=hash(req);if(!h)return fail('유효하지 않은 고객 링크입니다.',404);
 try{const q=await p.query(`SELECT o.id,o.order_number,o.payment_status,o.status,w.stage,w.due_at,c.phone_registered FROM shuk_admin_v2_customer c JOIN orders o ON o.id=c.order_id JOIN stores s ON s.id=o.store_id LEFT JOIN shuk_admin_v2_workflow w ON w.order_id=o.id WHERE c.token_hash=$1 AND s.slug='supercrispy-jc' AND o.type='takeout'`,[h]);const o=q.rows[0];if(!o)return fail('유효하지 않은 고객 링크입니다.',404);
 const notices=(await p.query(`SELECT event,state,message,created_at FROM shuk_admin_v2_notifications WHERE order_id=$1 ORDER BY created_at`,[o.id])).rows;
 const stage=o.status==='cancelled'?'cancelled':o.payment_status!=='paid'?'review':o.status==='completed'?'completed':o.status==='ready'&&o.stage==='ready'?'ready':o.status==='cooking'&&o.stage==='cooking'?'cooking':o.status==='accepted'&&!o.stage?'new':'review';
 return reply({ok:true,data:{orderNumber:o.order_number,stage,dueAt:o.due_at,registered:o.phone_registered,notices}});
 }catch{return fail('테스트 조회 실패',500);}}
export async function POST(req:NextRequest){const p=db();if(!p)return fail('격리 테스트 환경에서만 사용 가능합니다.',503);const h=hash(req);if(!h)return fail('유효하지 않은 고객 링크입니다.',404);
 try{const b=await req.json();if(b.phone!=='01000000000')return fail('가상 번호 010-0000-0000만 허용됩니다.',400);
 const q=await p.query(`UPDATE shuk_admin_v2_customer c SET phone_registered=true FROM orders o,stores s WHERE c.token_hash=$1 AND c.order_id=o.id AND o.store_id=s.id AND s.slug='supercrispy-jc' AND o.type='takeout' AND o.payment_status='paid' AND o.status='accepted'`,[h]);if(q.rowCount!==1)return fail('접수 전 결제 승인 주문만 등록할 수 있습니다.',409);return reply({ok:true,data:{registered:true}});
 }catch{return fail('가상 번호 등록 실패',500);}}
