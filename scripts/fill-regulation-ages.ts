/**
 * Fill explicit age_categories directly from stored regulations_url (PDF/HTML)
 * for upcoming public non-ride races that still have guessed/empty categories.
 *
 *   node scripts/with-node.cjs tsx scripts/fill-regulation-ages.ts [--apply] [--require-regulations] [--max=120] [--countries=CZ,SK,DE,AT,PL,CH,IT] [--ids=uuid1,uuid2]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parse } from "dotenv";

function loadLocalEnv(): void {
  try {
    const raw = readFileSync(resolve(".env.local"), "utf8");
    for (const [key, value] of Object.entries(parse(raw))) {
      process.env[key] ??= value;
    }
  } catch {
    // Environment provided directly.
  }
}

async function main(): Promise<void> {
  loadLocalEnv();
  const argv = process.argv.slice(2);
  const arg = (name: string) => argv.find((v) => v.startsWith(`--${name}=`))?.slice(name.length + 3);
  const apply = argv.includes("--apply") && !argv.includes("--dry-run");
  const requireRegulationsUrl = argv.includes("--require-regulations");
  const max = Number(arg("max") ?? 120);
  const countries = arg("countries")?.split(",").map((c) => c.trim()).filter(Boolean);
  const ids = arg("ids")?.split(",").map((id) => id.trim()).filter(Boolean);
  const verbose = argv.includes("--verbose");

  const { fillRegulationAgeCategories } = await import("../src/lib/catalog/regulation-ages");
  const result = await fillRegulationAgeCategories({
    max: Number.isFinite(max) && max > 0 ? max : 120,
    dryRun: !apply,
    requireRegulationsUrl,
    countries,
    ids,
    log: verbose ? (line) => console.error(line) : undefined,
  });
  console.log(`regulation_doc_ages ${JSON.stringify(result)}`);
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
