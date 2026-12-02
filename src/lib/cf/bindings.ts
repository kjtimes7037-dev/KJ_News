import { getCloudflareContext } from "@opennextjs/cloudflare";

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  meta: { last_row_id?: number; changes?: number };
}

export interface D1Statement {
  bind(...values: unknown[]): D1Statement;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  first<T = Record<string, unknown>>(): Promise<T | null>;
  run(): Promise<D1Result>;
}

export interface D1Like {
  prepare(sql: string): D1Statement;
  batch(statements: D1Statement[]): Promise<D1Result[]>;
}

export interface R2ObjectLike {
  key: string;
  size: number;
  uploaded: Date;
  httpEtag?: string;
  httpMetadata?: { contentType?: string };
}

export interface R2BodyLike extends R2ObjectLike {
  body: ReadableStream;
}

export interface R2Like {
  put(
    key: string,
    value: ArrayBuffer | ArrayBufferView | ReadableStream | string,
    options?: { httpMetadata?: { contentType?: string } },
  ): Promise<unknown>;
  get(key: string): Promise<R2BodyLike | null>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: {
    prefix?: string;
    cursor?: string;
    limit?: number;
  }): Promise<{ objects: R2ObjectLike[]; truncated: boolean; cursor?: string }>;
}

export interface Bindings {
  DB: D1Like;
  MEDIA: R2Like;
  AUTH_SECRET?: string;
}

export async function getBindings(): Promise<Bindings> {
  const { env } = await getCloudflareContext({ async: true });
  return env as unknown as Bindings;
}
