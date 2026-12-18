/**
 * Collect deterministic GPX and route-map links from upcoming races' websites.
 *
 *   npx tsx --env-file=.env.local scripts/fill-route-links.ts [--dry-run] [--apply] [--max=30] [--ids=id1,id2]
 */
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

if (!process.env.NEXT_PUBLIC_SUPABASE_URL && existsSync(resolve(process.cwd(), ".env.local"))) {
  for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
  }
}

const apply = process.argv.includes("--apply");
const dryRun = process.argv.includes("--dry-run") || !apply;
const maxArg = process.argv.find((a) => a.startsWith("--max="));
const max = maxArg ? Number(maxArg.slice(6)) : 30;
const idsArg = process.argv.find((a) => a.startsWith("--ids="));
const ids = idsArg
  ? idsArg
      .slice(6)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  : undefined;

async function main() {
  const { fillRouteLinks } = await import("../src/lib/catalog/route-links");
  const summary = await fillRouteLinks({
    max: Number.isFinite(max) && max > 0 ? max : 30,
    ids,
    dryRun,
    log: console.log,
  });
  console.log(JSON.stringify(summary));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
