import { NextRequest } from "next/server";
import { handleSeriesBySlugGet } from "@/lib/api/catalogue-endpoints";
import { requireSiteOrApiKey } from "@/lib/api/public-api-auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const denied = requireSiteOrApiKey(req);
  if (denied) return denied;
  const { slug } = await params;
  return handleSeriesBySlugGet(slug, "site");
}
