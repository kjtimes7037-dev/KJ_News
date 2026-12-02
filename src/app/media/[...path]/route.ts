import { NextRequest } from "next/server";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { getBindings } from "@/lib/cf/bindings";

// 파일 이름에 시각이 들어 있어 내용이 바뀌지 않으므로 오래 캐시한다.
// Cache API로 같은 도시락(PoP)에서는 R2를 다시 읽지 않아 요청·R2 사용량을 줄인다.
const CACHE_CONTROL = "public, max-age=31536000, immutable";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = path.map((p) => decodeURIComponent(p)).join("/");
  if (!key || key.includes("..")) return new Response("Not found", { status: 404 });

  const cache = (globalThis.caches as unknown as { default?: Cache } | undefined)?.default;
  const cacheKey = new Request(request.url, { method: "GET" });
  if (cache) {
    const hit = await cache.match(cacheKey);
    if (hit) return hit;
  }

  const { MEDIA } = await getBindings();
  const obj = await MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  headers.set("Content-Type", obj.httpMetadata?.contentType || "application/octet-stream");
  headers.set("Cache-Control", CACHE_CONTROL);
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);
  const response = new Response(obj.body, { headers });

  if (cache) {
    const copy = response.clone();
    // 응답을 먼저 돌려주고 캐시 저장은 뒤에서 한다.
    const { ctx } = await getCloudflareContext({ async: true });
    ctx.waitUntil(cache.put(cacheKey, copy).catch(() => undefined));
  }
  return response;
}
