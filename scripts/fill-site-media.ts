/**
 * Backfill `og_image_url` and `icon_url` on public events and series from their `website_url`.
 *
 *   node scripts/with-node.cjs ./node_modules/tsx/dist/cli.mjs scripts/fill-site-media.ts [--dry-run] [--limit=N] [--series-only] [--events-only] [--force]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

try {
  for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
} catch {
  // .env.local may be absent when env vars are supplied by local-run.sh or the shell.
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run") || args.includes("--dry");
const force = args.includes("--force");
const seriesOnly = args.includes("--series-only");
const eventsOnly = args.includes("--events-only");
const limitArg = args.find((a) => a.startsWith("--limit="));
const limit = limitArg ? Number(limitArg.slice(8)) : undefined;
const countriesArg = args.find((a) => a.startsWith("--countries="));
const countries = countriesArg
  ? countriesArg.slice("--countries=".length).split(",").map((c) => c.trim().toUpperCase()).filter(Boolean)
  : undefined;

if (limitArg && (!Number.isFinite(limit) || (limit ?? 0) <= 0)) {
  throw new Error(`Invalid --limit value: ${limitArg}`);
}
if (seriesOnly && eventsOnly) {
  throw new Error("Cannot combine --series-only and --events-only");
}

async function main() {
  const { fillEventSiteMedia, fillSeriesSiteMedia } = await import("../src/lib/catalog/site-media");

  const summary: Record<string, unknown> = { dryRun, force };

  if (!seriesOnly) {
    summary.events = await fillEventSiteMedia({
      ...(limit !== undefined ? { limit } : {}),
      ...(countries?.length ? { countries } : {}),
      dryRun,
      force,
      log: console.log,
    });
  }

  if (!eventsOnly) {
    summary.series = await fillSeriesSiteMedia({
      ...(limit !== undefined ? { limit } : {}),
      dryRun,
      force,
      log: console.log,
    });
  }

  console.log(`fill_site_media ${JSON.stringify(summary)}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
