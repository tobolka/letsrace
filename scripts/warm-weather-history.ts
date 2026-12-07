import { readFile } from "node:fs/promises";
import { parse } from "dotenv";
import { warmWeatherHistory } from "../src/lib/weather-history";

async function main() {
  for (const [key, value] of Object.entries(parse(await readFile(".env.local", "utf8")))) process.env[key] ??= value;
  // A backfill: every place that has no history yet, within an hour. A pass ends when it reaches the
  // provider's per-minute allowance, so wait that out and go on; a provider pause lasts ten minutes, so give up only after longer.
  const limit = Number(process.argv[2] ?? 1000), end = Date.now() + 60 * 60_000;
  for (let done = 0, empty = 0; done < limit && empty < 11 && Date.now() < end - 60_000;) {
    const result = await warmWeatherHistory(new Date().toISOString().slice(0, 10), end, limit - done);
    console.log(JSON.stringify(result));
    done += result.claimed;
    empty = result.updated ? 0 : empty + 1;
    if (!result.pendingPeriods || !result.deferred) break;
    await new Promise(resolve => setTimeout(resolve, 70_000));
  }
}
main().catch(error => { console.error(error instanceof Error ? error.message : "Weather history failed"); process.exitCode = 1; });
