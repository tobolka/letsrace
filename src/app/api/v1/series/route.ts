import { NextRequest } from "next/server";
import { handleSeriesGet } from "@/lib/api/catalogue-endpoints";
import { requireApiKey } from "@/lib/api/public-api-auth";

export async function GET(req: NextRequest) {
  const denied = requireApiKey(req);
  if (denied) return denied;
  return handleSeriesGet(req, "paid");
}
