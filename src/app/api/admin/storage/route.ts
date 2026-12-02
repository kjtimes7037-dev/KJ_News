import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { createServiceClient } from "@/lib/db/server";

const BUCKET = "press_image";

export async function GET(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  const params = request.nextUrl.searchParams;
  const folder = params.get("folder") ?? "";
  if (folder.includes("..")) {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }
  const limit = Math.min(Number(params.get("limit")) || 60, 200);
  const offset = Math.max(Number(params.get("offset")) || 0, 0);

  const client = await createServiceClient();
  const { data, error } = await client.storage.from(BUCKET).list(folder, { limit, offset });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    files: (data ?? []).map((f) => ({
      name: f.name,
      size: f.metadata.size,
      createdAt: f.created_at,
      url: client.storage.from(BUCKET).getPublicUrl(`${folder ? `${folder}/` : ""}${f.name}`).data
        .publicUrl,
    })),
  });
}

export async function DELETE(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  let body: { paths?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const paths = Array.isArray(body.paths)
    ? body.paths.filter((p): p is string => typeof p === "string" && !p.includes(".."))
    : [];
  if (paths.length === 0) return NextResponse.json({ error: "Bad request" }, { status: 400 });

  const client = await createServiceClient();
  const { error } = await client.storage.from(BUCKET).remove(paths);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
