import { NextResponse } from "next/server";
import { getSeriesBySlug } from "@/lib/events";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> },
) {
  const { slug } = await params;
  const data = await getSeriesBySlug(slug);
  if (!data) return NextResponse.json({ error: "Not found" }, { status: 404 });
  return NextResponse.json(data, {
    headers: {
      "Cache-Control": "public, max-age=60, stale-while-revalidate=600",
      "CDN-Cache-Control": "public, s-maxage=1800",
    },
  });
}
