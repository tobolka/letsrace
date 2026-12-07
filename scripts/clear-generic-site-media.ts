/**
 * Clear stored builder and platform images from races and series (the rules are in
 * src/lib/catalog/generic-media.ts, the same ones the collector and the pages use).
 *
 *   npx tsx scripts/clear-generic-site-media.ts --dry   list what would be cleared; writes the database nothing
 *   npx tsx scripts/clear-generic-site-media.ts         save the old values, then clear them
 *
 * Before any write, the old values go to reports/generic-media/<date>-before-clear.json, one entry per
 * table, id and field. To undo, set that field back to its saved value for that id.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { createServerSupabase } from "../src/lib/supabase/server";
import { genericMediaReason } from "../src/lib/catalog/generic-media";

for (const line of readFileSync(resolve(process.cwd(), ".env.local"), "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
}

const DRY = process.argv.includes("--dry");
const TODAY = new Date().toISOString().slice(0, 10);
const FIELDS = ["icon_url", "og_image_url"] as const;

type Row = { id: string; slug: string | null; icon_url: string | null; og_image_url: string | null };
type Hit = { table: "events" | "series"; id: string; slug: string | null; field: (typeof FIELDS)[number]; value: string; reason: string };

async function scan(db: ReturnType<typeof createServerSupabase>, table: "events" | "series"): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from(table)
      .select("id,slug,icon_url,og_image_url")
      .or("icon_url.not.is.null,og_image_url.not.is.null")
      .order("id")
      .range(from, from + 999);
    if (error) throw Error(`${table}: ${error.message}`);
    for (const row of (data ?? []) as unknown as Row[]) {
      for (const field of FIELDS) {
        const value = row[field];
        if (!value) continue;
        const reason = genericMediaReason(value);
        if (reason) hits.push({ table, id: row.id, slug: row.slug, field, value, reason });
      }
    }
    if (!data || data.length < 1000) break;
  }
  return hits;
}

async function main() {
  const db = createServerSupabase();
  const hits = [...(await scan(db, "events")), ...(await scan(db, "series"))];

  const byReason = new Map<string, Hit[]>();
  for (const h of hits) byReason.set(h.reason, [...(byReason.get(h.reason) ?? []), h]);
  console.log(`${DRY ? "DRY RUN, nothing written" : "APPLY"}: ${hits.length} stored values match (${new Set(hits.map((h) => `${h.table}:${h.id}`)).size} rows)`);
  for (const [reason, list] of [...byReason].sort((a, b) => b[1].length - a[1].length)) {
    const slugs = [...new Set(list.map((h) => h.slug ?? h.id))];
    console.log(`\n${list.length}x  ${reason}  (${slugs.length} rows, ${new Set(list.map((h) => h.value)).size} distinct URLs)`);
    console.log(`   example slugs: ${slugs.slice(0, 6).join(", ")}`);
    console.log(`   example URL:   ${list[0]!.value}`);
  }

  const dir = resolve(process.cwd(), "reports/generic-media");
  mkdirSync(dir, { recursive: true });
  const file = resolve(dir, `${TODAY}-${DRY ? "dry-run" : "before-clear"}.json`);
  writeFileSync(file, JSON.stringify({ date: TODAY, dry: DRY, count: hits.length, hits }, null, 2) + "\n");
  console.log(`\nlist written: ${file}`);
  if (DRY) return;

  let cleared = 0;
  for (const h of hits) {
    const patch = { [h.field]: null } as never;
    const { error } = await db.from(h.table).update(patch).eq("id", h.id);
    if (error) throw Error(`${h.table} ${h.id} ${h.field}: ${error.message}`);
    cleared += 1;
  }
  console.log(`cleared ${cleared} values`);

  const left = [...(await scan(db, "events")), ...(await scan(db, "series"))];
  console.log(`still matching after clear: ${left.length}`);
  if (left.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
