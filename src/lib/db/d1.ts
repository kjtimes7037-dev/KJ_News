import type { D1Like } from "@/lib/cf/bindings";
import type { Filter, Primitive, QueryResult, QuerySpec, Row } from "./query";

interface Relation {
  fk: string;
  table: string;
}

interface TableMeta {
  pk: string;
  bool: string[];
  json: string[];
  rels?: Record<string, Relation>;
}

const TABLES: Record<string, TableMeta> = {
  articles: {
    pk: "id",
    bool: [],
    json: ["tags"],
    rels: {
      categories: { fk: "category_id", table: "categories" },
      authors: { fk: "author_id", table: "authors" },
    },
  },
  categories: { pk: "id", bool: [], json: [] },
  authors: { pk: "id", bool: [], json: [] },
  contact_messages: { pk: "id", bool: [], json: [] },
  nf_imports: { pk: "id", bool: [], json: [] },
  site_settings: { pk: "key", bool: [], json: [] },
  popups: { pk: "id", bool: ["is_active", "is_ad"], json: [] },
  ad_banners: { pk: "id", bool: ["is_active"], json: [] },
  youtube_videos: { pk: "id", bool: ["is_active"], json: [] },
};

const IDENT = /^[a-z_][a-z0-9_]*$/;

function ident(name: string): string {
  if (!IDENT.test(name)) throw new Error(`허용되지 않는 식별자: ${name}`);
  return name;
}

function metaOf(table: string): TableMeta {
  const meta = TABLES[table];
  if (!meta) throw new Error(`알 수 없는 테이블: ${table}`);
  return meta;
}

function encode(meta: TableMeta, col: string, value: unknown): unknown {
  if (value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (meta.json.includes(col) && value !== null && typeof value !== "string") {
    return JSON.stringify(value);
  }
  if (value !== null && typeof value === "object") return JSON.stringify(value);
  return value;
}

function decodeRow(meta: TableMeta, row: Row): Row {
  const out: Row = { ...row };
  for (const col of meta.bool) {
    if (col in out && out[col] !== null) out[col] = Boolean(out[col]);
  }
  for (const col of meta.json) {
    if (col in out) {
      const raw = out[col];
      if (typeof raw === "string") {
        try {
          out[col] = JSON.parse(raw);
        } catch {
          out[col] = [];
        }
      } else if (raw === null) {
        out[col] = [];
      }
    }
  }
  return out;
}

function splitTopLevel(input: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let inQuote = false;
  let current = "";
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === "\\" && i + 1 < input.length) {
      current += ch + input[i + 1];
      i++;
      continue;
    }
    if (ch === '"') inQuote = !inQuote;
    if (!inQuote) {
      if (ch === "(" || ch === "{") depth++;
      if (ch === ")" || ch === "}") depth--;
      if (ch === "," && depth === 0) {
        parts.push(current);
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current) parts.push(current);
  return parts.map((p) => p.trim()).filter(Boolean);
}

function parseArrayValue(raw: string): string {
  let v = raw.trim();
  if (v.startsWith("{") && v.endsWith("}")) v = v.slice(1, -1);
  if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1);
  return v.replace(/\\(["\\])/g, "$1");
}

interface Where {
  sql: string;
  params: unknown[];
}

function numericList(values: Primitive[]): string | null {
  if (values.length === 0) return null;
  if (values.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return values.map((v) => String(v)).join(",");
  }
  return null;
}

function buildWhere(meta: TableMeta, filters: Filter[]): Where {
  const clauses: string[] = [];
  const params: unknown[] = [];

  for (const f of filters) {
    if (f.op === "or") {
      const subs: string[] = [];
      for (const part of splitTopLevel(f.expr)) {
        const first = part.indexOf(".");
        const second = part.indexOf(".", first + 1);
        if (first < 0 || second < 0) throw new Error(`or() 형식 오류: ${part}`);
        const col = ident(part.slice(0, first));
        const op = part.slice(first + 1, second);
        const val = part.slice(second + 1);
        if (op === "ilike" || op === "like") {
          subs.push(`${col} LIKE ? ESCAPE '\\'`);
          params.push(val);
        } else if (op === "eq") {
          subs.push(`${col} = ?`);
          params.push(val);
        } else if (op === "cs") {
          subs.push(`EXISTS (SELECT 1 FROM json_each(${col}) WHERE value = ?)`);
          params.push(parseArrayValue(val));
        } else {
          throw new Error(`or() 연산 미지원: ${op}`);
        }
      }
      clauses.push(subs.length ? `(${subs.join(" OR ")})` : "1=0");
      continue;
    }

    const col = ident(f.col);
    switch (f.op) {
      case "eq":
        if (f.val === null) clauses.push(`${col} IS NULL`);
        else {
          clauses.push(`${col} = ?`);
          params.push(encode(meta, col, f.val));
        }
        break;
      case "neq":
        if (f.val === null) clauses.push(`${col} IS NOT NULL`);
        else {
          clauses.push(`(${col} IS NULL OR ${col} <> ?)`);
          params.push(encode(meta, col, f.val));
        }
        break;
      case "gt":
      case "gte":
      case "lt":
      case "lte": {
        const sym = { gt: ">", gte: ">=", lt: "<", lte: "<=" }[f.op];
        clauses.push(`${col} ${sym} ?`);
        params.push(encode(meta, col, f.val));
        break;
      }
      case "like":
      case "ilike":
        clauses.push(`${col} LIKE ? ESCAPE '\\'`);
        params.push(f.val);
        break;
      case "in": {
        if (f.val.length === 0) {
          clauses.push("1=0");
          break;
        }
        const inline = numericList(f.val);
        if (inline) {
          clauses.push(`${col} IN (${inline})`);
        } else {
          clauses.push(`${col} IN (${f.val.map(() => "?").join(",")})`);
          params.push(...f.val.map((v) => encode(meta, col, v)));
        }
        break;
      }
      case "is":
        if (f.val === null) clauses.push(`${col} IS NULL`);
        else clauses.push(`${col} IS ${f.val ? "1" : "0"}`);
        break;
      case "notnull":
        clauses.push(`${col} IS NOT NULL`);
        break;
    }
  }

  return { sql: clauses.length ? ` WHERE ${clauses.join(" AND ")}` : "", params };
}

interface ParsedSelect {
  columns: string;
  embeds: string[];
}

function parseSelect(meta: TableMeta, select: string | undefined): ParsedSelect {
  const items = splitTopLevel(select && select.trim() ? select : "*");
  const cols: string[] = [];
  const embeds: string[] = [];
  for (const item of items) {
    const m = item.match(/^([a-z_][a-z0-9_]*)\(([\s\S]*)\)$/);
    if (m) {
      if (!meta.rels?.[m[1]]) throw new Error(`관계를 찾을 수 없음: ${m[1]}`);
      embeds.push(m[1]);
    } else if (item === "*") {
      cols.push("*");
    } else {
      cols.push(ident(item));
    }
  }
  if (cols.length === 0) cols.push("*");
  if (!cols.includes("*")) {
    for (const name of embeds) {
      const fk = meta.rels![name].fk;
      if (!cols.includes(fk)) cols.push(fk);
    }
  }
  return { columns: cols.join(", "), embeds };
}

async function attachEmbeds(
  db: D1Like,
  meta: TableMeta,
  rows: Row[],
  embeds: string[],
): Promise<void> {
  for (const name of embeds) {
    const rel = meta.rels![name];
    const ids = [
      ...new Set(
        rows.map((r) => r[rel.fk]).filter((v): v is number => typeof v === "number"),
      ),
    ];
    const byId = new Map<unknown, Row>();
    if (ids.length > 0) {
      const target = metaOf(rel.table);
      const res = await db
        .prepare(`SELECT * FROM ${rel.table} WHERE ${target.pk} IN (${ids.join(",")})`)
        .all<Row>();
      for (const r of res.results) byId.set(r[target.pk], decodeRow(target, r));
    }
    for (const row of rows) row[name] = byId.get(row[rel.fk]) ?? null;
  }
}

function toError(err: unknown): { message: string; code?: string } {
  const message = err instanceof Error ? err.message : String(err);
  let code: string | undefined;
  if (/UNIQUE constraint failed/i.test(message)) code = "23505";
  else if (/FOREIGN KEY constraint failed/i.test(message)) code = "23503";
  else if (/NOT NULL constraint failed/i.test(message)) code = "23502";
  else if (/CHECK constraint failed/i.test(message)) code = "23514";
  return { message, code };
}

function fail<T>(err: unknown): QueryResult<T> {
  return { data: null, error: toError(err), count: null };
}

function shape(spec: QuerySpec, rows: Row[], count: number | null): QueryResult {
  if (spec.single === "single") {
    if (rows.length !== 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple (or no) rows returned", code: "PGRST116" },
        count,
      };
    }
    return { data: rows[0], error: null, count };
  }
  if (spec.single === "maybe") {
    if (rows.length > 1) {
      return {
        data: null,
        error: { message: "JSON object requested, multiple rows returned", code: "PGRST116" },
        count,
      };
    }
    return { data: rows[0] ?? null, error: null, count };
  }
  return { data: rows, error: null, count };
}

export async function executeD1(db: D1Like, spec: QuerySpec): Promise<QueryResult> {
  try {
    const table = ident(spec.table);
    const meta = metaOf(table);

    if (spec.action === "select") {
      const parsed = parseSelect(meta, spec.select);
      const where = buildWhere(meta, spec.filters);
      let sql = `SELECT ${parsed.columns} FROM ${table}${where.sql}`;
      if (spec.orders.length) {
        sql += ` ORDER BY ${spec.orders.map((o) => `${ident(o.col)} ${o.asc ? "ASC" : "DESC"}`).join(", ")}`;
      }
      const params = [...where.params];
      if (spec.range) {
        sql += " LIMIT ? OFFSET ?";
        params.push(spec.range[1] - spec.range[0] + 1, spec.range[0]);
      } else if (typeof spec.limit === "number") {
        sql += " LIMIT ?";
        params.push(spec.limit);
      }
      const res = await db.prepare(sql).bind(...params).all<Row>();
      const rows = res.results.map((r) => decodeRow(meta, r));
      await attachEmbeds(db, meta, rows, parsed.embeds);

      let count: number | null = null;
      if (spec.count) {
        const c = await db
          .prepare(`SELECT COUNT(*) AS c FROM ${table}${where.sql}`)
          .bind(...where.params)
          .all<{ c: number }>();
        count = c.results[0]?.c ?? 0;
      }
      return shape(spec, rows, count);
    }

    if (spec.action === "insert" || spec.action === "upsert") {
      const list = Array.isArray(spec.values) ? spec.values : spec.values ? [spec.values] : [];
      if (list.length === 0) return { data: [], error: null, count: null };
      const statements = list.map((row) => {
        const cols = Object.keys(row).filter((c) => row[c] !== undefined).map(ident);
        let sql: string;
        if (cols.length === 0) {
          sql = `INSERT INTO ${table} DEFAULT VALUES`;
        } else {
          sql = `INSERT INTO ${table} (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`;
        }
        if (spec.action === "upsert") {
          const target = ident(spec.onConflict ?? meta.pk);
          const updates = cols.filter((c) => c !== target);
          sql += updates.length
            ? ` ON CONFLICT(${target}) DO UPDATE SET ${updates.map((c) => `${c} = excluded.${c}`).join(", ")}`
            : ` ON CONFLICT(${target}) DO NOTHING`;
        }
        sql += " RETURNING *";
        return db.prepare(sql).bind(...cols.map((c) => encode(meta, c, row[c])));
      });
      const results = await db.batch(statements);
      const rows = results.flatMap((r) => r.results as Row[]).map((r) => decodeRow(meta, r));
      if (!spec.returning) return { data: null, error: null, count: null };
      const parsed = parseSelect(meta, spec.select);
      await attachEmbeds(db, meta, rows, parsed.embeds);
      return shape(spec, rows, null);
    }

    if (spec.action === "update") {
      const values = (spec.values ?? {}) as Row;
      const cols = Object.keys(values).filter((c) => values[c] !== undefined).map(ident);
      if (cols.length === 0) return { data: spec.returning ? [] : null, error: null, count: null };
      const where = buildWhere(meta, spec.filters);
      const sql = `UPDATE ${table} SET ${cols.map((c) => `${c} = ?`).join(", ")}${where.sql} RETURNING *`;
      const res = await db
        .prepare(sql)
        .bind(...cols.map((c) => encode(meta, c, values[c])), ...where.params)
        .all<Row>();
      if (!spec.returning) return { data: null, error: null, count: null };
      const rows = res.results.map((r) => decodeRow(meta, r));
      await attachEmbeds(db, meta, rows, parseSelect(meta, spec.select).embeds);
      return shape(spec, rows, null);
    }

    if (spec.action === "delete") {
      const where = buildWhere(meta, spec.filters);
      const res = await db
        .prepare(`DELETE FROM ${table}${where.sql} RETURNING *`)
        .bind(...where.params)
        .all<Row>();
      const deleted = spec.count ? res.results.length : null;
      if (!spec.returning) return { data: null, error: null, count: deleted };
      return shape(spec, res.results.map((r) => decodeRow(meta, r)), deleted);
    }

    return fail(new Error(`지원하지 않는 동작: ${spec.action}`));
  } catch (err) {
    return fail(err);
  }
}

export async function incrementViewCount(db: D1Like, articleId: number): Promise<number | null> {
  const res = await db
    .prepare(
      "UPDATE articles SET view_count = COALESCE(view_count, 0) + 1 WHERE id = ? AND status = 'published' RETURNING view_count",
    )
    .bind(articleId)
    .all<{ view_count: number }>();
  return res.results[0]?.view_count ?? null;
}
