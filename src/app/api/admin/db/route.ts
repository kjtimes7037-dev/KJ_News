import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth";
import { getBindings } from "@/lib/cf/bindings";
import { executeD1 } from "@/lib/db/d1";
import type { QuerySpec } from "@/lib/db/query";

// 관리자 화면(브라우저)에서 직접 편집하는 테이블만 허용한다.
const ALLOWED_TABLES = new Set(["articles", "categories", "authors"]);
const ALLOWED_ACTIONS = new Set(["select", "insert", "update", "delete", "upsert"]);

export async function POST(request: NextRequest) {
  const auth = await requireAdmin();
  if (!auth.ok) return auth.response;

  let spec: QuerySpec;
  try {
    spec = await request.json();
  } catch {
    return NextResponse.json({ error: { message: "Invalid JSON" } }, { status: 400 });
  }
  if (
    !spec ||
    typeof spec.table !== "string" ||
    !ALLOWED_TABLES.has(spec.table) ||
    !ALLOWED_ACTIONS.has(spec.action) ||
    !Array.isArray(spec.filters) ||
    !Array.isArray(spec.orders)
  ) {
    return NextResponse.json({ error: { message: "허용되지 않은 요청입니다." } }, { status: 400 });
  }

  const { DB } = await getBindings();
  const result = await executeD1(DB, spec);
  return NextResponse.json(result);
}
