import { NextResponse, type NextRequest } from "next/server";
import { verifySession } from "./session";
import { SESSION_COOKIE } from "./types";

export async function updateSession(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isAdminRoute = pathname.startsWith("/admin") && !pathname.startsWith("/admin/login");

  if (isAdminRoute) {
    const payload = await verifySession(
      request.cookies.get(SESSION_COOKIE)?.value,
      process.env.AUTH_SECRET,
    );
    if (!payload) {
      const url = request.nextUrl.clone();
      url.pathname = "/admin/login";
      return NextResponse.redirect(url);
    }
  }

  return NextResponse.next({ request });
}
