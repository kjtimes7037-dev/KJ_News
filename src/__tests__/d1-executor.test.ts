import { describe, it, expect, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import type { D1Like, D1Result, D1Statement } from "@/lib/cf/bindings";
import { executeD1, incrementViewCount } from "@/lib/db/d1";
import { QueryBuilder } from "@/lib/db/query";
import {
  hashPassword,
  signSession,
  verifyPassword,
  verifySession,
} from "@/lib/session/session";

// node:sqlite를 D1 인터페이스로 감싸 실제 스키마로 질의를 검증한다.
/* eslint-disable @typescript-eslint/no-explicit-any */
async function makeD1(): Promise<D1Like> {
  const { DatabaseSync } = (await import("node:" + "sqlite")) as any;
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const f of ["0001_init", "0002_login_attempts", "0003_list_indexes"]) {
    sqlite.exec(readFileSync(`migrations/${f}.sql`, "utf8"));
  }

  const stmt = (sql: string, params: unknown[] = []): D1Statement => ({
    bind: (...values) => stmt(sql, values),
    async all<T>() {
      const s = sqlite.prepare(sql);
      const rows = s.all(...(params as never[])) as T[];
      return { results: rows, meta: {} } as D1Result<T>;
    },
    async first<T>() {
      const row = sqlite.prepare(sql).get(...(params as never[]));
      return (row ?? null) as T | null;
    },
    async run() {
      const info = sqlite.prepare(sql).run(...(params as never[]));
      return {
        results: [],
        meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) },
      };
    },
  });

  return {
    prepare: (sql) => stmt(sql),
    async batch(statements) {
      const out: D1Result[] = [];
      sqlite.exec("BEGIN");
      try {
        for (const s of statements) out.push(await s.all());
        sqlite.exec("COMMIT");
      } catch (err) {
        sqlite.exec("ROLLBACK");
        throw err;
      }
      return out;
    },
  };
}

let db: D1Like;
const q = (table: string) => new QueryBuilder((spec) => executeD1(db, spec), table);

beforeEach(async () => {
  db = await makeD1();
  await q("categories").insert({ name: "정치", slug: "politics" });
  await q("authors").insert({ name: "홍길동", role: "기자" });
});

async function addArticle(over: Record<string, unknown> = {}) {
  const { data, error } = await q("articles")
    .insert({
      title: "제목",
      content: "본문",
      excerpt: "요약",
      category_id: 1,
      author_id: 1,
      status: "published",
      published_at: "2026-01-01T00:00:00.000Z",
      tags: ["광주", "전남"],
      ...over,
    })
    .select()
    .single();
  expect(error).toBeNull();
  return data as Record<string, unknown>;
}

describe("D1 질의 실행기", () => {
  it("삽입 결과를 돌려주고 tags를 배열로 복원한다", async () => {
    const row = await addArticle();
    expect(row.tags).toEqual(["광주", "전남"]);
    expect(row.id).toBe(1);
  });

  it("카테고리·기자를 함께 가져오고 정렬·범위·건수를 적용한다", async () => {
    await addArticle({ title: "a", published_at: "2026-01-01T00:00:00.000Z" });
    await addArticle({ title: "b", published_at: "2026-01-02T00:00:00.000Z" });
    await addArticle({ title: "c", published_at: "2026-01-03T00:00:00.000Z" });
    const { data, count, error } = await q("articles")
      .select("*, categories(*), authors(*)", { count: "exact" })
      .eq("status", "published")
      .order("published_at", { ascending: false })
      .range(0, 1);
    expect(error).toBeNull();
    expect(count).toBe(3);
    expect(data!.map((r: { title: string }) => r.title)).toEqual(["c", "b"]);
    expect(data![0].categories.slug).toBe("politics");
    expect(data![0].authors.name).toBe("홍길동");
  });

  it("검색 or() 조건과 태그 포함 검사를 처리한다", async () => {
    await addArticle({ title: "광주 시청 소식", tags: ["행정"] });
    await addArticle({ title: "무관", excerpt: "x", tags: ["스포츠"] });
    const byTitle = await q("articles").select("id").or("title.ilike.%광주%,excerpt.ilike.%광주%");
    expect(byTitle.data).toHaveLength(1);
    const byTag = await q("articles").select("id").or('title.ilike.%없음%,tags.cs.{"스포츠"}');
    expect(byTag.data).toHaveLength(1);
  });

  it("수정·삭제와 수정 시각 갱신, 삭제 건수를 돌려준다", async () => {
    const row = await addArticle();
    const upd = await q("articles").update({ title: "바뀜" }).eq("id", row.id as number).select().single();
    expect(upd.data.title).toBe("바뀜");
    const del = await q("articles").delete({ count: "exact" }).neq("id", 0);
    expect(del.count).toBe(1);
  });

  it("중복·외래키 위반을 오류 코드로 변환한다", async () => {
    const dup = await q("categories").insert({ name: "다른", slug: "politics" });
    expect(dup.error?.code).toBe("23505");
    const fk = await q("articles").insert({
      title: "t", content: "c", category_id: 999, author_id: 1, status: "draft",
    });
    expect(fk.error?.code).toBe("23503");
  });

  it("single은 결과가 없으면 PGRST116, maybeSingle은 null", async () => {
    const one = await q("articles").select("*").eq("id", 99).single();
    expect(one.error?.code).toBe("PGRST116");
    const maybe = await q("articles").select("*").eq("id", 99).maybeSingle();
    expect(maybe.error).toBeNull();
    expect(maybe.data).toBeNull();
  });

  it("조회수는 발행된 기사만 올린다", async () => {
    const pub = await addArticle();
    const draft = await addArticle({ status: "draft" });
    expect(await incrementViewCount(db, pub.id as number)).toBe(1);
    expect(await incrementViewCount(db, pub.id as number)).toBe(2);
    expect(await incrementViewCount(db, draft.id as number)).toBeNull();
  });

  it("허용되지 않은 테이블·열 이름은 거부한다", async () => {
    const bad = await q("articles; DROP TABLE articles").select("*");
    expect(bad.error).not.toBeNull();
    const badCol = await q("articles").select("*").eq("title; DROP", "x");
    expect(badCol.error).not.toBeNull();
    expect((await q("articles").select("id")).error).toBeNull();
  });
});

describe("세션·비밀번호", () => {
  it("서명한 세션만 통과하고 변조·만료는 거부한다", async () => {
    const user = { id: "1", email: "a@b.c", name: "n", role: "admin" };
    const token = await signSession(user, "secret", 1_000_000);
    expect((await verifySession(token, "secret", 1_000_000))?.role).toBe("admin");
    expect(await verifySession(token, "other", 1_000_000)).toBeNull();
    expect(await verifySession(token + "x", "secret", 1_000_000)).toBeNull();
    expect(await verifySession(token, "secret", 1_000_000 + 8 * 24 * 3600 * 1000)).toBeNull();
    expect(await verifySession(undefined, "secret")).toBeNull();
  });

  it("비밀번호 해시를 검증한다", async () => {
    const hash = await hashPassword("pw-1234");
    expect(await verifyPassword("pw-1234", hash)).toBe(true);
    expect(await verifyPassword("틀림", hash)).toBe(false);
    expect(await verifyPassword("pw-1234", "plain")).toBe(false);
  });
});
