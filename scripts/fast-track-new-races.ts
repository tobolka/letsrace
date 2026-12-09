/**
 * New-Race Fast-Track Completion Engine CLI (Pillar 1).
 *
 * Completes newly discovered races right away (FCI/portal fast path, official website
 * discovery, site regulations discovery, and deterministic practical extraction)
 * without waiting 12-72 hours for disconnected cron steps. Dry-run by default unless --apply.
 *
 *   node scripts/with-node.cjs tsx scripts/fast-track-new-races.ts [--apply] [--hours=72] [--max=25] [--seconds=180] [--concurrency=4] [--ids=uuid1,uuid2] [--all-missing] [--force]
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parse } from "dotenv";

export function loadLocalEnv(): void {
  try {
    const raw = readFileSync(resolve(".env.local"), "utf8");
    for (const [key, value] of Object.entries(parse(raw))) {
      process.env[key] ??= value;
    }
  } catch {
    // Cloud/local runner may provide env vars directly without .env.local.
  }
}

export type FastTrackCliOptions = {
  apply: boolean;
  hours: number;
  allMissing: boolean;
  max: number;
  seconds: number;
  concurrency: number;
  ids?: string[];
  force: boolean;
  verbose: boolean;
};

export function parseFastTrackArgs(argv: string[]): FastTrackCliOptions {
  const arg = (key: string) => argv.find((value) => value.startsWith(`--${key}=`))?.slice(key.length + 3);
  const parsePositiveNumber = (name: string, raw: string | undefined, fallback: number): number => {
    if (raw === undefined) return fallback;
    const num = Number(raw);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error(`Invalid --${name} value: ${raw}`);
    }
    return num;
  };
  const parsePositiveInt = (name: string, raw: string | undefined, fallback: number): number => {
    const num = parsePositiveNumber(name, raw, fallback);
    if (!Number.isInteger(num)) {
      throw new Error(`Invalid --${name} integer: ${raw}`);
    }
    return num;
  };

  const apply = argv.includes("--apply") && !argv.includes("--dry-run");
  const hours = parsePositiveNumber("hours", arg("hours"), 72);
  const allMissing = argv.includes("--all-missing");
  const max = parsePositiveInt("max", arg("max"), 25);
  const seconds = parsePositiveNumber("seconds", arg("seconds"), 180);
  const concurrency = parsePositiveInt("concurrency", arg("concurrency"), 4);
  const idsRaw = arg("ids");
  const ids = idsRaw
    ? idsRaw
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean)
    : undefined;
  const force = argv.includes("--force");
  const verbose = argv.includes("--verbose");

  return { apply, hours, allMissing, max, seconds, concurrency, ids, force, verbose };
}

async function main(): Promise<void> {
  loadLocalEnv();
  const opts = parseFastTrackArgs(process.argv.slice(2));
  const { runFastTrack } = await import("../src/lib/pipeline2/fast-track");
  const result = await runFastTrack({
    apply: opts.apply,
    hours: opts.hours,
    allMissing: opts.allMissing,
    max: opts.max,
    seconds: opts.seconds,
    concurrency: opts.concurrency,
    ids: opts.ids,
    force: opts.force,
    log: opts.verbose ? (line) => console.error(line) : undefined,
  });
  console.log(`fast_track_result ${JSON.stringify(result)}`);
}

const isMain =
  (typeof require !== "undefined" && typeof module !== "undefined" && require.main === module) ||
  (Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1]!)).href);

if (isMain) {
  main()
    .then(() => {
      // Orphaned timed-out fetches must not hold the CLI process open after the result is printed.
      process.exit(0);
    })
    .catch((error) => {
      console.error(error instanceof Error ? error.message : String(error));
      process.exit(1);
    });
}
