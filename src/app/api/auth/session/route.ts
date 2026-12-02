import { NextResponse } from "next/server";
import { createClient } from "@/lib/db/server";

export async function GET() {
  const client = await createClient();
  const {
    data: { user },
  } = await client.auth.getUser();
  if (!user) return NextResponse.json({ user: null });
  return NextResponse.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.user_metadata.name || user.email,
      role: user.app_metadata.role || "viewer",
    },
  });
}
