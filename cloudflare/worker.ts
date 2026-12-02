import { default as handler } from "../.open-next/worker.js";

type Env = {
  CRON_SECRET?: string;
  NEXT_PUBLIC_SITE_URL?: string;
};

export default {
  fetch: handler.fetch,
  // Replaces vercel.json cron (0 21 * * * UTC)
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const base = env.NEXT_PUBLIC_SITE_URL || "https://kjtimes.co.kr";
    const req = new Request(`${base}/api/cron/publish-scheduled`, {
      headers: { Authorization: `Bearer ${env.CRON_SECRET ?? ""}` },
    });
    ctx.waitUntil(
      (handler.fetch as (r: Request, e: Env, c: unknown) => Promise<Response>)(req, env, ctx),
    );
  },
};

// Durable-object classes re-exported only if enabled in open-next.config.ts
export * from "../.open-next/worker.js";
