import { NextResponse } from "next/server";
import { getSiteUrl } from "@/lib/seo";

export function GET() {
  const base = getSiteUrl();
  const body = [
    "# Let's Race robots.txt",
    "User-agent: *",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /admin/",
    "Allow: /api/events",
    "Allow: /api/series",
    "Allow: /api/races.ics",
    "Disallow: /api/",
    "Disallow: /race-card/",
    "Disallow: /*?*country=",
    "Disallow: /*?*dateFrom=",
    "Disallow: /*?*west=",
    "Disallow: /*?*q=",
    "",
    // Crawlers that read the whole catalogue in every language cost more of the
    // hosting allowance than they bring: one made 45% of a day's requests. A named
    // group replaces the one above for that crawler, so it repeats the rules.
    "User-agent: OAI-SearchBot",
    "Allow: /",
    "Disallow: /admin",
    "Disallow: /admin/",
    "Disallow: /api/",
    "Disallow: /de/",
    "Disallow: /pl/",
    "Disallow: /sk/",
    "Disallow: /race-card/",
    "Disallow: /*?*country=",
    "Disallow: /*?*dateFrom=",
    "Disallow: /*?*west=",
    "Disallow: /*?*q=",
    "Disallow: /*-2025$",
    "",
    "User-agent: Amazonbot",
    "Disallow: /",
    "",
    "User-agent: Reflectionbot",
    "Disallow: /",
    "",
    // SEO tools and a shopping search read thousands of race pages a day and send no riders.
    "User-agent: SemrushBot",
    "Disallow: /",
    "",
    "User-agent: Amzn-SearchBot",
    "Disallow: /",
    "",
    // Backlink, AI training, and heavy scrapers that burn hosting CPU and send no riders.
    // Cloudflare WAF also blocks them at the edge; this tells the polite ones not to come.
    ...[
      "SERankingBacklinksBot",
      "MJ12bot",
      "AhrefsBot",
      "DotBot",
      "BLEXBot",
      "DataForSeoBot",
      "meta-webindexer",
      "meta-externalagent",
      "ExaSearchBot",
      "ExaSearchBot-Images",
      "Epochal-Search",
      "Bytespider",
      "GPTBot",
      "ClaudeBot",
      "CCBot",
      "PetalBot",
      "Barkrowler",
    ].flatMap(bot => [`User-agent: ${bot}`, "Disallow: /", ""]),
    // A comment, not a directive: "Agentmap:" is not part of the robots.txt
    // grammar and validators read it as a malformed file. The catalogue is
    // already announced properly by the Link headers and under /.well-known.
    `# Agent catalogue: ${base}/.well-known/ai-catalog.json`,
    "",
    `Sitemap: ${base}/sitemap.xml`,
    `Host: ${base}`,
    "",
  ].join("\n");

  return new NextResponse(body, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
      "CDN-Cache-Control": "public, s-maxage=3600",
    },
  });
}
