import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/db/server";

export async function GET() {
  const dbClient = await createServiceClient();

  const { data, error } = await dbClient
    .from("ad_banners")
    .select("*")
    .eq("is_active", true)
    .order("sort_order");

  if (error) return NextResponse.json({ banners: {} });

  const grouped: Record<string, NonNullable<typeof data>> = {
    main_news_below: [],
    category_below: [],
    latest_below: [],
  };

  for (const banner of data || []) {
    if (grouped[banner.slot]) {
      grouped[banner.slot].push(banner);
    }
  }

  return NextResponse.json({ banners: grouped });
}
