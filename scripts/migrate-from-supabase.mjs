// 기존 Supabase 데이터를 D1·R2로 옮기는 1회용 스크립트. Supabase는 읽기만 한다.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-from-supabase.mjs db  <출력폴더>
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate-from-supabase.mjs media <출력폴더>
//
// db    : <출력폴더>/data.sql 생성 (이후 wrangler d1 execute kj-news --remote --file data.sql)
// media : <출력폴더>/media/ 아래로 press_image 파일을 내려받고 files.json 생성
//         (이후 node scripts/upload-media.mjs <출력폴더> --remote)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";

const [mode, outDir] = process.argv.slice(2);
const base = (process.env.SUPABASE_URL ?? "").replace(/\/$/, "");
const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const siteUrl = (process.env.SITE_URL ?? "https://www.kjtimes.co.kr").replace(/\/$/, "");
if (!["db", "media"].includes(mode) || !outDir || !base || !key) {
  console.error("사용법: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY 환경변수 + (db|media) <출력폴더>");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });
const headers = { apikey: key, Authorization: `Bearer ${key}` };
const BUCKET = "press_image";
const PUBLIC_PREFIX = `${base}/storage/v1/object/public/${BUCKET}/`;

// ── 스키마(마이그레이션 파일)에서 테이블·열 목록을 읽는다 ──
function parseSchema() {
  const sql = readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8");
  const tables = {};
  for (const m of sql.matchAll(/CREATE TABLE (\w+) \(([\s\S]*?)\n\);/g)) {
    const cols = [];
    for (const line of m[2].split("\n")) {
      const c = line.match(/^ {2}([a-z_]+) /);
      if (c && !["primary", "foreign", "unique", "check", "constraint"].includes(c[1])) cols.push(c[1]);
    }
    tables[m[1]] = cols;
  }
  return tables;
}

const ORDER = [
  "categories",
  "authors",
  "articles",
  "nf_imports",
  "contact_messages",
  "site_settings",
  "popups",
  "ad_banners",
  "youtube_videos",
];
const BOOLEAN_COLUMNS = new Set(["is_active", "is_ad"]);
const JSON_COLUMNS = new Set(["tags"]);
const TIMESTAMP = /(_at|^date)$/;

function normalize(col, value) {
  if (value === null || value === undefined) return null;
  if (BOOLEAN_COLUMNS.has(col)) return value ? 1 : 0;
  if (JSON_COLUMNS.has(col)) return JSON.stringify(Array.isArray(value) ? value : []);
  if (typeof value === "object") return JSON.stringify(value);
  if (typeof value === "string") {
    let v = value.split(PUBLIC_PREFIX).join(`${siteUrl}/media/`);
    if (TIMESTAMP.test(col) && /^\d{4}-\d{2}-\d{2}[T ]/.test(v)) {
      const d = new Date(/[zZ]|[+-]\d{2}(:?\d{2})?$/.test(v) ? v : `${v}Z`);
      if (!Number.isNaN(d.getTime())) v = d.toISOString();
    }
    return v;
  }
  return value;
}

const lit = (v) =>
  v === null ? "NULL" : typeof v === "number" ? String(v) : `'${String(v).split("'").join("''")}'`;

async function fetchAll(table) {
  const rows = [];
  for (let offset = 0; ; offset += 1000) {
    const res = await fetch(`${base}/rest/v1/${table}?select=*&order=${table === "site_settings" ? "key" : "id"}.asc&limit=1000&offset=${offset}`, { headers });
    if (res.status === 404) return rows;
    if (!res.ok) throw new Error(`${table} 조회 실패: ${res.status} ${await res.text()}`);
    const page = await res.json();
    rows.push(...page);
    if (page.length < 1000) break;
  }
  return rows;
}

async function exportDb() {
  const schema = parseSchema();
  const out = ["PRAGMA defer_foreign_keys = on;"];
  const summary = {};
  for (const table of ORDER) {
    const cols = schema[table];
    if (!cols) throw new Error(`스키마에 ${table} 없음`);
    const rows = await fetchAll(table);
    summary[table] = rows.length;
    for (const r of rows) {
      const use = cols.filter((c) => c in r);
      const vals = use.map((c) => lit(normalize(c, r[c])));
      out.push(`INSERT INTO ${table} (${use.join(", ")}) VALUES (${vals.join(", ")});`);
    }
  }
  // 자동증가 시퀀스는 INSERT 시 자동 갱신된다.
  writeFileSync(join(outDir, "data.sql"), out.join("\n") + "\n");
  console.log("data.sql 생성:", summary);
}

async function listObjects(prefix = "") {
  const files = [];
  for (let offset = 0; ; offset += 100) {
    const res = await fetch(`${base}/storage/v1/object/list/${BUCKET}`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: "name", order: "asc" } }),
    });
    if (!res.ok) throw new Error(`목록 조회 실패: ${res.status}`);
    const page = await res.json();
    for (const o of page) {
      if (o.id === null) files.push(...(await listObjects(`${prefix}${o.name}/`)));
      else files.push({ key: `${prefix}${o.name}`, type: o.metadata?.mimetype ?? "application/octet-stream", size: o.metadata?.size ?? 0 });
    }
    if (page.length < 100) break;
  }
  return files;
}

async function exportMedia() {
  const files = await listObjects();
  console.log(`파일 ${files.length}개`);
  let done = 0;
  const queue = [...files];
  async function worker() {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const dest = join(outDir, "media", f.key);
      mkdirSync(dirname(dest), { recursive: true });
      const res = await fetch(`${PUBLIC_PREFIX}${f.key.split("/").map(encodeURIComponent).join("/")}`);
      if (!res.ok) throw new Error(`다운로드 실패 ${f.key}: ${res.status}`);
      writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      if (++done % 50 === 0) console.log(`${done}/${files.length}`);
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  writeFileSync(join(outDir, "files.json"), JSON.stringify(files, null, 2));
  console.log("다운로드 완료:", done);
}

await (mode === "db" ? exportDb() : exportMedia());
