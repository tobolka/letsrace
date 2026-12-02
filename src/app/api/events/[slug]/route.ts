import { NextRequest } from "next/server";
import { handleEventBySlugGet } from "@/lib/api/catalogue-endpoints";
import { requireSiteOrApiKey } from "@/lib/api/public-api-auth";

/**
 * One race with everything its own page knows — the timetable, fees,
 * categories, organiser — for the race card on the map, which opens from the
 * slimmer list rows. Read from the same cached loader as the race page so
 * opening a card costs no database read once cached.
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ slug: string }> },
) {
  const denied = requireSiteOrApiKey(req);
  if (denied) return denied;
  const { slug } = await params;
  return handleEventBySlugGet(slug, "site");
}
