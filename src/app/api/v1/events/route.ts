import { NextRequest } from "next/server";
import { handleEventsGet } from "@/lib/api/catalogue-endpoints";
import { requireApiKey } from "@/lib/api/public-api-auth";

export async function GET(req: NextRequest) {
  const denied = requireApiKey(req);
  if (denied) return denied;
  return handleEventsGet(req, "paid");
}
