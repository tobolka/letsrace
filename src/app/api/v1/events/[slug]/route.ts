import { NextRequest } from "next/server";
import { handleEventBySlugGet } from "@/lib/api/catalogue-endpoints";
import { requireApiKey } from "@/lib/api/public-api-auth";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const denied = requireApiKey(req);
  if (denied) return denied;
  const { slug } = await params;
  return handleEventBySlugGet(slug, "paid");
}
