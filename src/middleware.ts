import { NextRequest, NextResponse } from 'next/server';

// This branch is for UI and synthetic-order validation only.
// Prevent the existing preview checkout from reaching production order/PG routes.
export function middleware(req: NextRequest) {
  if (process.env.VERCEL_ENV !== 'preview') return NextResponse.next();
  const path = req.nextUrl.pathname;
  if (path.startsWith('/api/payment') ||
      (path.startsWith('/api/orders') && !['GET','HEAD','OPTIONS'].includes(req.method)) ||
      (path.startsWith('/api/dashboard') && !['GET','HEAD','OPTIONS'].includes(req.method)) ||
      (['/api/upload','/api/banner-upload','/api/bulk-upload'].some(p=>path===p||path.startsWith(p+'/')))) {
    return NextResponse.json({ok:false,message:'미리보기 환경에서는 실제 주문·결제·메뉴 변경을 차단합니다.'},{status:403,headers:{'Cache-Control':'no-store'}});
  }
  return NextResponse.next();
}
export const config = { matcher: ['/api/:path*'] };
