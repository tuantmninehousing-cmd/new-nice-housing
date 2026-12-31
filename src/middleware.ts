import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { jwtVerify } from "jose";

const ADMIN_COOKIE_NAME = "admin_token";
const JWT_SECRET = process.env.JWT_SECRET ?? "Ninehousing-jwt-secret-change-in-production";

// API có thông tin khách, tài khoản, doanh thu: chỉ người đã đăng nhập quản trị mới xem được
const PRIVATE_API = /^\/api\/(bookings|users|dashboard|admin)(\/|$)/;
// API khách được gửi dữ liệu lên khi chưa đăng nhập. Mọi lệnh thêm, sửa, xóa khác đều cần đăng nhập quản trị.
const PUBLIC_WRITE = /^\/api\/(auth\/(login|logout)|nine-chat(\/staff)?|booking-request)\/?$/;

async function isAdmin(request: NextRequest): Promise<boolean> {
  const token = request.cookies.get(ADMIN_COOKIE_NAME)?.value;
  if (!token) return false;
  try {
    await jwtVerify(token, new TextEncoder().encode(JWT_SECRET));
    return true;
  } catch {
    return false;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname.startsWith("/api/")) {
    const reading = ["GET", "HEAD", "OPTIONS"].includes(request.method);
    const open = !PRIVATE_API.test(pathname) && (reading || PUBLIC_WRITE.test(pathname));
    if (open || (await isAdmin(request))) return NextResponse.next();
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (pathname === "/admin/login" || (await isAdmin(request))) return NextResponse.next();
  const res = NextResponse.redirect(new URL("/admin/login", request.url));
  if (request.cookies.has(ADMIN_COOKIE_NAME)) res.cookies.delete(ADMIN_COOKIE_NAME);
  return res;
}

export const config = {
  matcher: ["/admin/:path*", "/api/:path*"],
};
