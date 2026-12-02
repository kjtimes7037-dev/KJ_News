import { NextRequest, NextResponse } from "next/server";
import { getBindings } from "@/lib/cf/bindings";
import { hashPassword, signSession, verifyPassword } from "@/lib/session/session";
import { ADMIN_HINT_COOKIE, SESSION_COOKIE, SESSION_TTL_SECONDS } from "@/lib/session/types";

interface AdminRow {
  id: number;
  email: string;
  name: string | null;
  password_hash: string;
  role: string;
}

// 존재하지 않는 계정에도 같은 계산 시간을 쓰기 위한 더미 해시
let dummyHash: Promise<string> | null = null;

export async function POST(request: NextRequest) {
  let body: { email?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "잘못된 요청입니다." }, { status: 400 });
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 256) {
    return NextResponse.json({ error: "이메일과 비밀번호를 확인해 주세요." }, { status: 400 });
  }

  const { DB, AUTH_SECRET } = await getBindings();
  const secret = AUTH_SECRET ?? process.env.AUTH_SECRET;
  if (!secret) {
    return NextResponse.json({ error: "서버 설정 오류" }, { status: 500 });
  }

  const row = await DB.prepare(
    "SELECT id, email, name, password_hash, role FROM admin_users WHERE email = ?",
  )
    .bind(email)
    .first<AdminRow>();

  const ok = row
    ? await verifyPassword(password, row.password_hash)
    : await (dummyHash ??= hashPassword("dummy")).then((h) => verifyPassword(password, h)).then(() => false);

  if (!row || !ok) {
    return NextResponse.json({ error: "로그인 정보가 올바르지 않습니다." }, { status: 401 });
  }

  const token = await signSession(
    { id: String(row.id), email: row.email, name: row.name || row.email, role: row.role },
    secret,
  );
  const res = NextResponse.json({
    user: { id: String(row.id), email: row.email, name: row.name || row.email, role: row.role },
  });
  const secure = request.nextUrl.protocol === "https:";
  res.cookies.set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  res.cookies.set(ADMIN_HINT_COOKIE, "1", {
    httpOnly: false,
    secure,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  return res;
}
