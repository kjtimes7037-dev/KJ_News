import { QueryBuilder, type QueryResult, type QuerySpec } from "./query";

async function remote(spec: QuerySpec): Promise<QueryResult> {
  try {
    const res = await fetch("/api/admin/db", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(spec),
    });
    const json = await res.json().catch(() => null);
    if (json && "data" in json) return json as QueryResult;
    const message =
      (json && (json.error?.message ?? json.error)) || `요청 실패 (${res.status})`;
    return { data: null, error: { message: String(message) }, count: null };
  } catch (err) {
    return {
      data: null,
      error: { message: err instanceof Error ? err.message : String(err) },
      count: null,
    };
  }
}

/** 브라우저용: 관리자 API를 거쳐 articles/categories/authors를 편집한다. */
export function createClient() {
  return {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    from: (table: string): QueryBuilder<any[]> => new QueryBuilder(remote, table),
  };
}
