export interface AppUser {
  id: string;
  email: string;
  app_metadata: { role?: string };
  user_metadata: { name?: string };
}

export interface SessionPayload {
  sub: string;
  email: string;
  name: string;
  role: string;
  exp: number;
}

export const SESSION_COOKIE = "kj_session";
// 화면 표시용(관리자 링크 노출) 보조 쿠키. 인증 판단에는 쓰지 않는다.
export const ADMIN_HINT_COOKIE = "kj_admin";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
