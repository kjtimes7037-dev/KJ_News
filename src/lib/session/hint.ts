import { ADMIN_HINT_COOKIE } from "./types";

/** 브라우저에서 관리자 링크 노출 여부만 판단한다. 권한 검증은 항상 서버가 한다. */
export function hasAdminHint(): boolean {
  if (typeof document === "undefined") return false;
  return document.cookie.split("; ").some((c) => c === `${ADMIN_HINT_COOKIE}=1`);
}
