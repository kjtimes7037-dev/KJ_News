import { NextRequest } from "next/server";
import { getBindings } from "@/lib/cf/bindings";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const { path } = await params;
  const key = path.map((p) => decodeURIComponent(p)).join("/");
  if (!key || key.includes("..")) return new Response("Not found", { status: 404 });

  const { MEDIA } = await getBindings();
  const obj = await MEDIA.get(key);
  if (!obj) return new Response("Not found", { status: 404 });

  const headers = new Headers();
  headers.set("Content-Type", obj.httpMetadata?.contentType || "application/octet-stream");
  headers.set("Cache-Control", "public, max-age=31536000, immutable");
  if (obj.httpEtag) headers.set("ETag", obj.httpEtag);
  return new Response(obj.body, { headers });
}
