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

  // 로그인 시도 제한: 15분 안에 5번 실패하면 해시 계산 전에 막는다(CPU 절약 + 무차별 대입 방지).
  const ip = request.headers.get("cf-connecting-ip") ?? "unknown";
  const throttleKey = `${email}|${ip}`;
  const now = Date.now();
  const since = now - 15 * 60 * 1000;
  const failed = await DB.prepare("SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?")
    .bind(throttleKey, since)
    .first<{ n: number }>();
  if ((failed?.n ?? 0) >= 5) {
    return NextResponse.json(
      { error: "로그인 시도가 너무 많습니다. 잠시 후 다시 시도해 주세요." },
      { status: 429 },
    );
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
    await DB.prepare("INSERT INTO login_attempts (key, at) VALUES (?, ?)").bind(throttleKey, now).run();
    await DB.prepare("DELETE FROM login_attempts WHERE at < ?").bind(since).run();
    return NextResponse.json({ error: "로그인 정보가 올바르지 않습니다." }, { status: 401 });
  }

  await DB.prepare("DELETE FROM login_attempts WHERE key = ?").bind(throttleKey).run();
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
