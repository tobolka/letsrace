/**
 * Prints ready-to-paste Facebook / Instagram post text for upcoming early-bird fee deadlines
 * and shows the direct 1080×1080 PNG card URL.
 *
 * Usage:
 *   npx tsx scripts/generate-social-card.ts --country=CZ --locale=cs --days=60 --limit=6
 */
import { readFileSync } from "node:fs";
import { parse } from "dotenv";

async function main() {
  for (const [k, v] of Object.entries(parse(readFileSync(".env.local", "utf8")))) {
    process.env[k] ??= v;
  }
  const arg = (name: string) =>
    process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

  const countryCode = arg("country")?.toUpperCase() || "CZ";
  const locale = arg("locale") || "cs";
  const maxDays = Number(arg("days")) || 60;
  const limit = Number(arg("limit")) || 6;

  const { listEarlyBirdRaces } = await import("../src/lib/early-bird");
  const { buildEarlyBirdPostText } = await import("../src/lib/og/early-bird-social-card");
  const { pragueIsoDate } = await import("../src/lib/plan-digest");

  const races = await listEarlyBirdRaces({
    today: pragueIsoDate(new Date()),
    countryCode,
    maxDays,
    limit,
  });

  console.log("=== TEXT PŘÍSPĚVKU ===\n");
  console.log(buildEarlyBirdPostText({ races, locale, countryCode }));
  console.log("\n=== 1080×1080 PNG KARTA ===");
  console.log(
    `https://letsrace.cz/social-card/early-bird?locale=${locale}&country=${countryCode}&days=${maxDays}&limit=${limit}`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
