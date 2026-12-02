import { cookies } from "next/headers";
import { getBindings } from "@/lib/cf/bindings";
import { payloadToUser, verifySession } from "@/lib/session/session";
import { SESSION_COOKIE, type AppUser } from "@/lib/session/types";
import { SITE_URL } from "@/lib/constants";
import { executeD1, incrementViewCount } from "./d1";
import { QueryBuilder, type QueryResult } from "./query";
import { createStorage } from "./storage";

export interface ServerClient {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from(table: string): QueryBuilder<any[]>;
  rpc(name: string, args: Record<string, unknown>): Promise<QueryResult<number | null>>;
  storage: ReturnType<typeof createStorage>;
  auth: {
    getUser(): Promise<{ data: { user: AppUser | null }; error: null }>;
  };
}

async function build(): Promise<ServerClient> {
  const { DB, MEDIA, AUTH_SECRET } = await getBindings();
  return {
    from: (table) => new QueryBuilder((spec) => executeD1(DB, spec), table),
    async rpc(name, args) {
      if (name !== "increment_view_count") {
        return { data: null, error: { message: `알 수 없는 함수: ${name}` }, count: null };
      }
      try {
        const value = await incrementViewCount(DB, Number(args.article_id_param));
        return { data: value, error: null, count: null };
      } catch (err) {
        return {
          data: null,
          error: { message: err instanceof Error ? err.message : String(err) },
          count: null,
        };
      }
    },
    storage: createStorage(MEDIA, SITE_URL),
    auth: {
      async getUser() {
        const store = await cookies();
        const payload = await verifySession(
          store.get(SESSION_COOKIE)?.value,
          AUTH_SECRET ?? process.env.AUTH_SECRET,
        );
        return { data: { user: payload ? payloadToUser(payload) : null }, error: null };
      },
    },
  };
}

/** 로그인 세션 확인(auth.getUser)이 필요한 라우트용. */
export async function createClient(): Promise<ServerClient> {
  return build();
}

/** 서버 전용 DB·스토리지 접근. */
export async function createServiceClient(): Promise<ServerClient> {
  return build();
}
