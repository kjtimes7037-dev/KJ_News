import { NextResponse } from "next/server";
import { ADMIN_HINT_COOKIE, SESSION_COOKIE } from "@/lib/session/types";

export async function POST() {
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE, "", { httpOnly: true, path: "/", maxAge: 0 });
  res.cookies.set(ADMIN_HINT_COOKIE, "", { path: "/", maxAge: 0 });
  return res;
}
