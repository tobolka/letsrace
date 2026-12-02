import { NextRequest } from "next/server";
import { handleEventsGet } from "@/lib/api/catalogue-endpoints";
import { requireSiteOrApiKey } from "@/lib/api/public-api-auth";

export async function GET(req: NextRequest) {
  const denied = requireSiteOrApiKey(req);
  if (denied) return denied;
  return handleEventsGet(req, "site");
}
