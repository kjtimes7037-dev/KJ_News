// 관리자 계정 INSERT 문을 출력한다. 비밀번호는 환경변수로만 받는다.
//   ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_NAME=... node scripts/create-admin.mjs > admin.sql
//   npx wrangler d1 execute kj-news --remote --file admin.sql
import { webcrypto as crypto } from "node:crypto";

const email = (process.env.ADMIN_EMAIL ?? "").trim().toLowerCase();
const password = process.env.ADMIN_PASSWORD ?? "";
const name = process.env.ADMIN_NAME ?? email;
if (!email || password.length < 12) {
  console.error("ADMIN_EMAIL, ADMIN_PASSWORD(12자 이상)가 필요합니다.");
  process.exit(1);
}

const b64url = (bytes) =>
  Buffer.from(bytes).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const iterations = 20_000;
const salt = crypto.getRandomValues(new Uint8Array(16));
const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, [
  "deriveBits",
]);
const bits = await crypto.subtle.deriveBits(
  { name: "PBKDF2", hash: "SHA-256", salt, iterations },
  key,
  256,
);
const hash = `pbkdf2$${iterations}$${b64url(salt)}$${b64url(new Uint8Array(bits))}`;
const quote = (s) => `'${String(s).split("'").join("''")}'`;
console.log(
  `INSERT INTO admin_users (email, name, password_hash, role) VALUES (${quote(email)}, ${quote(name)}, ${quote(hash)}, 'admin')` +
    ` ON CONFLICT(email) DO UPDATE SET name = excluded.name, password_hash = excluded.password_hash;`,
);
