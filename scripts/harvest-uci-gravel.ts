/**
 * UCI Gravel World Series (ucigravelworldseries.com) harvester for tracked countries.
 * Reads the official calendar, visits every tracked-country race detail page, attaches
 * each race to the `uci-gravel-world-series` series, upgrades level/website/media/routes,
 * and publishes missing qualifiers. Dry unless --apply.
 *
 *   node scripts/with-node.cjs ./node_modules/tsx/dist/cli.mjs scripts/harvest-uci-gravel.ts [--apply]
 */
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const fold = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("ß", "ss")
    .replaceAll("ł", "l")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");

const GENERIC = new Set([
  "uci", "gravel", "world", "series", "race", "tour", "festival", "2025", "2026", "2027", "2028",
]);
const tokens = (text: string) =>
  new Set((fold(text).match(/[a-z0-9]{3,}/g) ?? []).filter((w) => !GENERIC.has(w)));

const REPLACEABLE_MEDIA_HOSTS = [
  "pzkol.pl",
  "cycloscape.com",
  "endu.net",
  "raceresult.com",
  "granfondoguide.com",
  "federciclismo.it",
  "rad-net.de",
];

function isReplaceableMediaUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  if (/cropped-favicon/i.test(url) && url.includes("ucigravelworldseries.com")) return true;
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").toLowerCase();
    return REPLACEABLE_MEDIA_HOSTS.some((h) => host === h || host.endsWith(`.${h}`));
  } catch {
    return true;
  }
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

type EventRow = {
  id: string;
  slug: string;
  name: string;
  start_date: string;
  end_date: string | null;
  visibility: string;
  status: string;
  series_id: string | null;
  level: string | null;
  disciplines: string[] | null;
  website_url: string | null;
  registration_url: string | null;
  regulations_url: string | null;
  results_url: string | null;
  og_image_url: string | null;
  icon_url: string | null;
  public_revision: string;
  location: { id: string; municipality: string | null; country_code: string | null } | null;
};

async function main() {
  try {
    for (const [k, v] of Object.entries(parse(readFileSync(".env.local")))) process.env[k] ??= v;
  } catch {
    // env vars may already be set
  }

  const apply = process.argv.includes("--apply");
  const {
    UCI_GRAVEL_CALENDAR_URL,
    UCI_GRAVEL_SERIES_NAME,
    UCI_GRAVEL_SERIES_SLUG,
    buildUciGravelPracticalDetails,
    parseUciGravelCalendar,
    parseUciGravelDetail,
  } = await import("../src/lib/catalog/uci-gravel-world-series");
  const { attachEventSeries } = await import("../src/lib/catalog/event-series");
  const { saveFoundLinks, savePracticalDetails } = await import("../src/lib/catalog/practical-enrichment");
  const { fetchBot } = await import("../src/lib/http/fetch");
  const { createServerSupabase } = await import("../src/lib/supabase/server");
  const { isAggregatorUrl, isDumpListingUrl } = await import("../src/lib/watcher/public-url");

  const db = createServerSupabase();

  // 1. Fetch calendar
  const calRes = await fetchBot(UCI_GRAVEL_CALENDAR_URL, { timeoutMs: 20_000 });
  if (!calRes.ok) throw new Error(`Calendar fetch failed: ${calRes.status}`);
  const calHtml = await calRes.text();
  const entries = parseUciGravelCalendar(calHtml, { trackedOnly: true });
  console.log(`UCI Gravel World Series: ${entries.length} tracked-country qualifiers`);

  // 2. Ensure series exists
  let { data: series } = await db
    .from("series")
    .select("id,slug,name,website_url,facebook_url,og_image_url,icon_url,disciplines,level,competition_type,visibility")
    .eq("slug", UCI_GRAVEL_SERIES_SLUG)
    .maybeSingle();

  if (!series) {
    if (apply) {
      const { data: created, error } = await db
        .from("series")
        .insert({
          slug: UCI_GRAVEL_SERIES_SLUG,
          name: UCI_GRAVEL_SERIES_NAME,
          name_normalized: "uci gravel world series",
          website_url: UCI_GRAVEL_CALENDAR_URL,
          facebook_url: "https://www.facebook.com/ucigravelworldseries",
          disciplines: ["gravel"],
          age_categories: ["elite", "amateur", "masters"],
          audience_hint: "adults",
          series_type: "cup",
          level: "international",
          competition_type: "uci",
          status: "active",
          visibility: "public",
          source_url: UCI_GRAVEL_CALENDAR_URL,
          source_kind: "uci",
        })
        .select("id,slug,name,website_url,facebook_url,og_image_url,icon_url,disciplines,level,competition_type,visibility")
        .single();
      if (error) throw new Error(`Create series failed: ${error.message}`);
      series = created;
      console.log(`  + created series ${series.slug} (${series.id})`);
    } else {
      console.log(`  [dry] would create series ${UCI_GRAVEL_SERIES_SLUG}`);
    }
  } else {
    const patch: {
      website_url?: string;
      facebook_url?: string;
      level?: string;
      competition_type?: string;
    } = {};
    if (series.website_url !== UCI_GRAVEL_CALENDAR_URL) patch.website_url = UCI_GRAVEL_CALENDAR_URL;
    if (!series.facebook_url) patch.facebook_url = "https://www.facebook.com/ucigravelworldseries";
    if (series.level !== "international") patch.level = "international";
    if (series.competition_type !== "uci") patch.competition_type = "uci";
    if (Object.keys(patch).length && apply) {
      await db.from("series").update(patch).eq("id", series.id);
      console.log(`  ~ updated series ${series.slug}: ${Object.keys(patch).join(", ")}`);
    }
  }

  // 3. Process each tracked qualifier
  for (const entry of entries) {
    await wait(350);
    const res = await fetchBot(entry.detailUrl, { timeoutMs: 20_000 });
    if (!res.ok) {
      console.log(`  ! ${entry.name}: HTTP ${res.status} (${entry.detailUrl})`);
      continue;
    }
    const detail = parseUciGravelDetail(await res.text(), entry.detailUrl);
    const startDate = detail.startDate ?? entry.startDate;
    const countryCode = detail.countryCode ?? entry.countryCode;
    if (!countryCode) continue;

    // Match existing event in catalogue
    const { data: candidates, error: candErr } = await db
      .from("events")
      .select(
        "id,slug,name,start_date,end_date,visibility,status,series_id,level,disciplines,website_url,registration_url,regulations_url,results_url,og_image_url,icon_url,public_revision,location:locations(id,municipality,country_code)",
      )
      .gte("start_date", addDays(startDate, -2))
      .lte("start_date", addDays(startDate, 2))
      .is("merged_into_id", null)
      .returns<EventRow[]>();
    if (candErr) throw new Error(candErr.message);

    const wantedTokens = tokens(`${detail.name} ${detail.city ?? entry.city}`);
    const match = (candidates ?? [])
      .filter((c) => c.location?.country_code === countryCode)
      .map((c) => {
        const cTokens = tokens(`${c.name} ${c.location?.municipality ?? ""}`);
        let overlap = 0;
        for (const t of wantedTokens) if (cTokens.has(t)) overlap++;
        const sameDate = c.start_date === startDate ? 10 : 0;
        const gravel = (c.disciplines ?? []).includes("gravel") ? 5 : 0;
        return { row: c, score: overlap * 3 + sameDate + gravel, overlap };
      })
      .filter((x) => x.overlap >= 1)
      .sort((a, b) => b.score - a.score)[0]?.row;

    if (!match) {
      console.log(`  ? UNMATCHED ${startDate} [${countryCode}] ${detail.name} (${detail.city}) — ${entry.detailUrl}`);
      continue;
    }

    const actions: string[] = [];

    // Attach to series
    if (series && match.series_id !== series.id) {
      actions.push(`series=${series.slug}`);
      if (apply) {
        await attachEventSeries(db, match.id, series.id, { primary: true, source: "uci_gravel" });
      }
    }

    // Upgrade website if missing, aggregator, dump, or pointing to ucigravelworldseries.com
    const currentWeb = match.website_url;
    const shouldReplaceWeb =
      Boolean(detail.websiteUrl) &&
      (!currentWeb ||
        currentWeb.includes("ucigravelworldseries.com") ||
        /pzkol\.pl|federciclismo\.it|rad-net\.de|cycloscape\.com/i.test(currentWeb) ||
        isAggregatorUrl(currentWeb) ||
        isDumpListingUrl(currentWeb));
    if (shouldReplaceWeb && detail.websiteUrl) {
      actions.push(`website=${detail.websiteUrl}`);
      if (apply) {
        if (!currentWeb) {
          await saveFoundLinks(match, { website: detail.websiteUrl });
        } else {
          await db.from("events").update({ website_url: detail.websiteUrl }).eq("id", match.id);
        }
      }
    }

    // Upgrade level, disciplines, media
    const directPatch: {
      level?: string;
      disciplines?: string[];
      og_image_url?: string;
      icon_url?: string;
    } = {};
    if (match.level !== "international" && match.level !== "world_cup" && match.level !== "world_championship") {
      directPatch.level = "international";
      actions.push("level=international");
    }
    if (!(match.disciplines ?? []).includes("gravel")) {
      directPatch.disciplines = [...(match.disciplines ?? []), "gravel"];
      actions.push("discipline+=gravel");
    }
    if (detail.heroImageUrl && isReplaceableMediaUrl(match.og_image_url)) {
      directPatch.og_image_url = detail.heroImageUrl;
      actions.push("og_image");
    }
    if (detail.logoUrl && isReplaceableMediaUrl(match.icon_url)) {
      directPatch.icon_url = detail.logoUrl;
      actions.push("icon");
    }
    if (Object.keys(directPatch).length && apply) {
      const { error: uErr } = await db.from("events").update(directPatch).eq("id", match.id);
      if (uErr) console.log(`    ! update error: ${uErr.message}`);
    }

    // Save practical details (organizer + routes + course map images)
    const editionYear = Number(startDate.slice(0, 4));
    const pd = buildUciGravelPracticalDetails(detail, editionYear);
    if (Object.keys(pd).length) {
      actions.push(`pd(${Object.keys(pd).join(",")})`);
      if (apply) {
        await savePracticalDetails(match.id, match.public_revision, pd);
      }
    }

    console.log(
      `  ${apply ? "✓" : "•"} ${startDate} [${countryCode}] ${match.name} (${match.slug}) -> ${actions.join(", ") || "no changes"}`,
    );
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
