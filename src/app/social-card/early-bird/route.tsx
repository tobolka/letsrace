import { NextRequest, NextResponse } from "next/server";
import { buildEarlyBirdPostText, renderEarlyBirdSocialCard } from "@/lib/og/early-bird-social-card";
import { listEarlyBirdRaces } from "@/lib/early-bird";
import { pragueIsoDate } from "@/lib/plan-digest";

export const dynamic = "force-dynamic";

/**
 * Generates a 1080×1080 PNG card (or ready-to-paste post text with `?format=text`)
 * highlighting races whose early-bird entry fee wave ends soon.
 *
 * Example:
 *   /social-card/early-bird?locale=cs&country=CZ&days=60&limit=6
 *   /social-card/early-bird?locale=cs&country=CZ&format=text
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const locale = sp.get("locale") || "cs";
  const countryCode = sp.get("country")?.toUpperCase() || null;
  const maxDays = Math.min(Math.max(Number(sp.get("days")) || 60, 1), 180);
  const limit = Math.min(Math.max(Number(sp.get("limit")) || 6, 1), 6);
  const formatMode = sp.get("format");

  if (formatMode === "text") {
    const races = await listEarlyBirdRaces({
      today: pragueIsoDate(new Date()),
      countryCode,
      maxDays,
      limit,
    });
    const text = buildEarlyBirdPostText({ races, locale, countryCode });
    return new NextResponse(text, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "CDN-Cache-Control": "public, s-maxage=1800",
      },
    });
  }

  return renderEarlyBirdSocialCard({
    locale,
    countryCode,
    maxDays,
    limit,
    headlineLead: sp.get("lead"),
    headlineAccent: sp.get("accent"),
    subtitle: sp.get("subtitle"),
    headers: {
      "CDN-Cache-Control": "public, s-maxage=1800",
    },
  });
}
