/**
 * Hand the agent's verified findings to the gate. This is the only place where anything the
 * agent said reaches the server, and only as a proposal: pipeline_apply_proposal decides, under
 * the same locks and rules as for every other reader, and what it writes can be rolled back.
 *
 *   tsx scripts/agent-apply.ts --answers=<dir> [--apply]
 *
 * Without --apply it only says what it would hand in. A finding goes on only if
 *   - agent-verify found its quote on the page it names,
 *   - the document is about this race by the same test the readers use, and
 *   - it is not simply the race's own page, which we already hold.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { parse } from "dotenv";
import { distinctiveWords, documentIsAboutRace } from "../src/lib/catalog/race-completeness";
import { quoteStatesDate } from "../src/lib/catalog/quoted-date";
import { readDocument } from "../src/lib/catalog/regulation-ages";
import { readRadsportEvent } from "../src/lib/catalog/radsport-page";
import { mergeFoundRaces, type FoundRace } from "../src/lib/pipeline2/agent-case-groups";
import { isGenericSeriesRegulationsUrl } from "../src/lib/pipeline2/agent-detail-sources";

export const AGENT_READER = "agent", AGENT_VERSION = "agent-1";
const arg = (key: string) => process.argv.find(value => value.startsWith(`--${key}=`))?.slice(key.length + 3);
const samePage = (a: string | null, b: string | null) => { try { const norm = (u: string) => { const url = new URL(u); return url.hostname.replace(/^www\./, "") + url.pathname.replace(/\/$/, "") + url.search; }; return Boolean(a && b) && norm(a!) === norm(b!); } catch { return false; } };
const replaceJson = (file: string, value: unknown) => {
  const temporary = file + "." + process.pid + ".tmp";
  writeFileSync(temporary, JSON.stringify(value, null, 1));
  renameSync(temporary, file);
};

async function main() {
  const answers = arg("answers"); if (!answers) throw Error("--answers=<dir> is needed");
  const apply = process.argv.includes("--apply");
  const today = new Date().toISOString().slice(0, 10);
  const pages = new Map<string, string>();
  const page = async (url: string) => {
    // radsport-events.de pages carry no text without a script: its own API holds the words a reader sees there.
    if (!pages.has(url)) pages.set(url, (await readRadsportEvent(url)) ?? (await readDocument(url, { maxBytes: 8 * 1024 * 1024 }).catch(() => null))?.text ?? "");
    return pages.get(url)!;
  };
  const verified = JSON.parse(readFileSync(join(answers, "verified.json"), "utf8")) as { case: string; kind: string; verdict: string; verified: boolean | null; answerAt?: string; verifiedRaces?: number[]; checks?: { url: string; quoteFound: boolean }[] }[];
  const doneFile = join(answers, "applied.json");
  const done: Record<string, { at: string; outcome: string; reason?: string | null; key?: string }> = existsSync(doneFile) ? JSON.parse(readFileSync(doneFile, "utf8")) : {};
  const needsHandoff = (row: typeof verified[number]) => {
    if (done[row.case] && (!row.answerAt || done[row.case]!.at >= row.answerAt)) return false;
    const file = join(answers, row.case + ".json");
    if (!existsSync(file)) return false;
    return !row.answerAt || JSON.parse(readFileSync(file, "utf8")).at === row.answerAt;
  };
  const todo = verified.filter(row => row.kind === "find_regulations" && row.verdict === "found" && row.verified === true && needsHandoff(row));
  // Doubles inside the catalogue, and races a calendar lists that we do not hold.
  const pairs = verified.filter(row =>
    (row.case.startsWith("pair-") && ["same", "different"].includes(row.verdict)
      || row.case.startsWith("duplicate-") && row.verdict === "same")
    && row.verified === true && needsHandoff(row)
  );
  const calendars = verified.filter(row => row.kind === "find_races" && row.verified === true && needsHandoff(row));
  const totals: Record<string, number> = {};
  const defer = (name: string, outcome: string, reason?: string | null) => { totals[outcome] = (totals[outcome] ?? 0) + 1; console.log(`${outcome}${reason ? ` (${reason})` : ""}: ${name}`); };
  const note = (name: string, outcome: string, reason?: string | null, key?: string) => { defer(name, outcome, reason); if (apply) { done[name] = { at: new Date().toISOString(), outcome, reason, key }; replaceJson(doneFile, done); } };
  if (todo.length) {
    const priorities: Record<string, number> = { applied: 5, held: 4, unreadable: 3, rejected: 2, skipped: 1 };
    for (const [key, value] of Object.entries(parse(readFileSync(resolve(__dirname, "..", ".env.local"), "utf8")))) process.env[key] ??= value;
    const { createServerSupabase } = await import("../src/lib/supabase/server");
    const db = createServerSupabase();
    // The generated types do not know the two new functions yet.
    const call = (name: string, params: object) => (db as unknown as { rpc(name: string, params: object): PromiseLike<{ data: unknown; error: { message: string } | null }> }).rpc(name, params);
    for (const row of todo) {
      const answer = JSON.parse(readFileSync(join(answers, `${row.case}.json`), "utf8")).answer as { race: string; same_race_ids?: string[]; url: string; quote: string };
      // One search for several records of one race (agent-cases groups them): each record gets the same proposal.
      let best: { outcome: string; reason?: string | null; key?: string } | undefined;
      const consider = (outcome: string, reason?: string | null, key?: string) => {
        if (!best || (priorities[outcome] ?? 2) > (priorities[best.outcome] ?? 2)) best = { outcome, reason, key };
      };
      for (const raceId of [answer.race, ...(answer.same_race_ids ?? [])]) {
      const { data: race, error } = await db.from("events").select("id,name,start_date,end_date,website_url,regulations_url,location:locations(municipality)").eq("id", raceId).maybeSingle();
      if (error) throw Error(error.message);
      // A race the Mac knows and the server does not is not ours to fill yet.
      if (!race) { consider("skipped", "race_not_on_server"); continue; }
      if ((race.end_date ?? race.start_date) < today) { consider("skipped", "past_race"); continue; }
      const canUpgradeGenericRules =
        isGenericSeriesRegulationsUrl(race.regulations_url) &&
        !isGenericSeriesRegulationsUrl(answer.url) &&
        !samePage(answer.url, race.regulations_url);
      if (race.regulations_url && !canUpgradeGenericRules) { consider("skipped", "field_filled"); continue; }
      if (samePage(answer.url, race.website_url)) { consider("skipped", "same_as_website"); continue; }
      const text = await page(answer.url);
      if (!text.trim()) { consider("unreadable", "fetch_empty"); continue; }
      const location = race.location as { municipality?: string | null } | { municipality?: string | null }[] | null;
      const municipality = (Array.isArray(location) ? location[0]?.municipality : location?.municipality) ?? null;
      // Either the readers' own test says the document is about this race, or the agent's quote, which was found
      // on the page, states this race's day and month, the document carries the year, and it names the race or its town.
      // A series' regulations list every round's date in one line; the readers' test, written for one race a page, misses those.
      const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
      const pageText = fold(text), named = [...distinctiveWords(race.name), ...(municipality ? fold(municipality).split(/[^a-z0-9]+/).filter(word => word.length >= 4) : [])];
      // "11. 11., 18. 11., 25. 11., 2. 12. 2026": one of several days listed with their months, and the year in the same words.
      const [year, month, day] = race.start_date.split("-").map(Number);
      const inList = new RegExp(`(?<![\\d.])0?${day}\\.\\s*0?${month}\\.(?!\\d)`).test(answer.quote) && answer.quote.includes(String(year));
      const byQuote = (quoteStatesDate(answer.quote, race.start_date) || inList) && text.includes(race.start_date.slice(0, 4)) && named.some(word => pageText.includes(word));
      if (!documentIsAboutRace(text, { name: race.name, start_date: race.start_date, municipality }) && !byQuote) { consider("held", "not_clearly_this_race"); continue; }
      if (!apply) { consider("would_propose"); continue; }
      const submitted = await call("pipeline_submit_proposal", { p_event: race.id, p_field: "regulations_url", p_value: answer.url, p_source: answer.url, p_quote: answer.quote, p_reader: AGENT_READER, p_version: AGENT_VERSION, p_task: `agent:${row.case}` });
      if (submitted.error) throw Error(submitted.error.message);
      const decided = await call("pipeline_apply_proposal", { p_key: submitted.data as string });
      if (decided.error) throw Error(decided.error.message);
      const decision = decided.data as { status: string; reason: string | null };
      consider(decision.status, decision.reason, submitted.data as string);
      }
      if (best?.outcome === "unreadable") defer(row.case, "unreadable_retry", best.reason);
      else if (best) note(row.case, best.outcome, best.reason, best.key);
    }
  }
  if (pairs.length || calendars.length) {
    for (const [key, value] of Object.entries(parse(readFileSync(resolve(__dirname, "..", ".env.local"), "utf8")))) process.env[key] ??= value;
    const { createServerSupabase } = await import("../src/lib/supabase/server");
    const { differentInstalment, isSeparateRace, mergeEventPair, mergeKeeper } = await import("../src/lib/catalog/merge-duplicates");
    const { saveCandidate } = await import("../src/lib/discovery/review");
    const db = createServerSupabase();
    const samePageAs = (url: string, pages: (string | null | undefined)[]) => pages.some(page => samePage(url, page ?? null));
    for (const row of pairs) {
      const answer = JSON.parse(readFileSync(join(answers, `${row.case}.json`), "utf8")).answer as { a: string; b: string; note: string | null };
      const { data, error } = await db.from("events").select("id,name,start_date,end_date,website_url,registration_url,series_id,fingerprint,disciplines,visibility,merged_into_id,location:locations(lat,lng,name,municipality,country_code),series:series!events_series_id_fkey(name),sources:event_sources(id,watched_url_id,external_id,source_url),overrides:event_overrides(locked_fields)").in("id", [answer.a, answer.b]);
      if (error) throw Error(error.message);
      type Side = Omit<import("../src/lib/catalog/merge-duplicates").MergeDuplicateRow, "sources"> & { visibility: string | null; merged_into_id: string | null; sources: { id: string; watched_url_id: string | null; external_id: string | null; source_url: string | null }[] | null };
      const sides = (data ?? []) as unknown as Side[], a = sides.find(side => side.id === answer.a), b = sides.find(side => side.id === answer.b);
      if (!a || !b) { note(row.case, "skipped", "race_not_on_server"); continue; }
      if (a.merged_into_id || b.merged_into_id) { note(row.case, "skipped", "already_merged"); continue; }
      if ((a.end_date ?? a.start_date) < today || (b.end_date ?? b.start_date) < today) { note(row.case, "skipped", "past_race"); continue; }
      if (row.verdict === "different") {
        if (apply) {
          const [left, right] = [a.id, b.id].sort();
          const saved = await db.from("duplicate_reviews").upsert({ left_id: left!, right_id: right!, verdict: "separate", note: `agent: ${answer.note ?? ""}`.slice(0, 300) }, { onConflict: "left_id,right_id", ignoreDuplicates: true });
          if (saved.error) throw Error(saved.error.message);
        }
        note(row.case, apply ? "recorded_separate" : "would_record_separate"); continue;
      }
      // "same": the names must not say otherwise, the days must touch, and each race's own page must be among the quoted ones.
      if (a.visibility !== "public" || b.visibility !== "public") { note(row.case, "held", "not_both_public"); continue; }
      if (isSeparateRace(a.name, b.name) || differentInstalment(a.name, b.name)) { note(row.case, "held", "names_say_separate"); continue; }
      if (Math.abs(Date.parse(a.start_date) - Date.parse(b.start_date)) > 86_400_000) { note(row.case, "held", "days_apart"); continue; }
      const quoted = (row.checks ?? []).filter(check => check.quoteFound).map(check => check.url);
      const pagesOf = (side: Side) => [side.website_url, side.registration_url, ...(side.sources ?? []).map(source => source.source_url)];
      if (!quoted.some(url => samePageAs(url, pagesOf(a))) || !quoted.some(url => samePageAs(url, pagesOf(b)))) { note(row.case, "held", "evidence_from_one_side"); continue; }
      if (process.env.AGENT_MERGES === "0") { defer(row.case, "held", "merges_switched_off"); continue; }
      if (!apply) { note(row.case, "would_merge"); continue; }
      const keep = mergeKeeper(a, b), drop = keep.id === a.id ? b : a;
      // Kept whole in pipeline_merge_history; scripts/restore-event-merge.ts undoes it.
      await mergeEventPair(keep.id, drop.id);
      note(row.case, "merged", null, `${keep.id}<-${drop.id}`);
    }
    // The same race found on two views of one calendar is one lead with every page that lists it.
    const caseKind = (name: string) => { try { return JSON.parse(readFileSync(join(answers, "..", "cases", `${name}.json`), "utf8")).source?.kind as string | undefined; } catch { return undefined; } };
    const found = calendars.flatMap(row => {
      const answer = JSON.parse(readFileSync(join(answers, `${row.case}.json`), "utf8")).answer as { races: FoundRace[] };
      return (row.verifiedRaces ?? []).map(index => answer.races[index]).filter((race): race is FoundRace => Boolean(race)).map(race => ({ ...race, from: row.case, sourceKind: caseKind(row.case) }));
    });
    const tally = new Map<string, { saved: number; published: number }>(calendars.map(row => [row.case, { saved: 0, published: 0 }]));
    const retryCases = new Set<string>();
    for (const race of mergeFoundRaces(found)) {
      if (race.start_date < today) continue;
      const count = (field: "saved" | "published") => { for (const name of race.from_cases) tally.get(name)![field]++; };
      // Only a national federation's own calendar may speak for a race without a person looking.
      const sourceKind = found.some(item => race.from_cases.includes(item.from!) && item.sourceKind === "federation") ? "federation" : undefined;
      {
        if (!apply) { count("saved"); continue; }
        const text = await page(race.url);
        if (!text.trim()) { for (const name of race.from_cases) retryCases.add(name); continue; }
        // A candidate is a lead for the existing review, not a race: nothing is published from here.
        const event = { externalId: `agent:${createHash("md5").update(`${race.name}|${race.start_date}`).digest("hex").slice(0, 12)}`, name: race.name, startDate: race.start_date, ...(race.end_date ? { endDate: race.end_date } : {}), placeText: race.place ?? "",
          ...(race.country ? { countryHint: race.country } : {}), ...(race.discipline ? { discipline: [race.discipline] } : {}), sourceUrl: race.url, evidence: { quote: race.quote, sourceUrl: race.url, method: AGENT_READER, version: AGENT_VERSION, ...(race.urls.length > 1 ? { alsoListedAt: race.urls.filter(url => url !== race.url) } : {}) } };
        const candidate = await saveCandidate(db, event as never, { sourceUrl: race.url, documentHash: createHash("sha256").update(text).digest("hex"), reason: "agent_found_in_calendar", ...(race.country ? { country: race.country } : {}) });
        count("saved");
        // Published only through the existing reviewed-candidate path, which fetches the source again, checks the
        // quote, the date with its year, the place, and refuses a race the catalogue already holds. Everything
        // short of that stays a lead for a later look.
        if (candidate.rejected || sourceKind !== "federation" || !race.country || !race.discipline || !race.place || !race.quote.includes(race.start_date.slice(0, 4))) continue;
        const near = await db.from("events").select("id,name,start_date").is("merged_into_id", null).gte("start_date", new Date(Date.parse(race.start_date) - 86_400_000).toISOString().slice(0, 10)).lte("start_date", new Date(Date.parse(race.start_date) + 86_400_000).toISOString().slice(0, 10));
        if (near.error) throw Error(near.error.message);
        const words = distinctiveWords(race.name);
        if ((near.data ?? []).some(known => { const other = distinctiveWords(known.name); return words.length > 0 && words.filter(word => other.includes(word)).length >= Math.min(2, words.length); })) continue;
        const { data: stored } = await db.from("pipeline_candidates").select("id,evidence_hash,status").eq("candidate_key", candidate.candidate_key).eq("evidence_hash", candidate.evidence_hash).maybeSingle();
        if (!stored || !["pending", "waiting"].includes(stored.status)) continue;
        const manifest = join(answers, `decision-${stored.id}.json`);
        writeFileSync(manifest, JSON.stringify([{ id: stored.id, evidenceHash: stored.evidence_hash, action: "publish", reason: "Agent found it on the national federation's calendar; the quote, date, year and place were found on the page again", expectedEventId: null, authority: "national_federation", checked: { identity: true, date: true, place: true, discipline: true, authority: true } }]));
        const ran = spawnSync(process.execPath, [resolve(__dirname, "..", "node_modules/tsx/dist/cli.mjs"), resolve(__dirname, "review-discovery-candidates.ts"), `--decisions=${manifest}`, "--apply"], { cwd: resolve(__dirname, ".."), encoding: "utf8", timeout: 240_000 });
        if (ran.status === 0) count("published"); else console.warn(`Kandidát ${race.name} nezveřejněn: ${(ran.stderr || ran.stdout).split("\n").filter(Boolean).at(-1)?.slice(0, 200)}`);
      }
    }
    for (const row of calendars) {
      const { saved, published } = tally.get(row.case)!;
      if (retryCases.has(row.case)) defer(row.case, "unreadable_retry", `${saved} saved, ${published} published`);
      else note(row.case, apply ? "candidates_saved" : "would_save_candidates", `${saved} saved, ${published} published`);
    }
  }
  // Websites the explorer suggested: the agent's verified verdict decides, so no suggestion waits for a person.
  const sites = verified.filter(row => row.kind === "judge_source" && row.verified === true && ["watch", "skip"].includes(row.verdict) && needsHandoff(row));
  if (sites.length) {
    for (const [key, value] of Object.entries(parse(readFileSync(resolve(__dirname, "..", ".env.local"), "utf8")))) process.env[key] ??= value;
    const { createServerSupabase } = await import("../src/lib/supabase/server");
    const db = createServerSupabase();
    for (const row of sites) {
      const answer = JSON.parse(readFileSync(join(answers, `${row.case}.json`), "utf8")).answer as { url: string; verdict: "watch" | "skip"; kind?: string; reason?: string; note: string | null };
      const { data: link, error } = await db.from("discovered_links").select("id,status,from_watched_url_id").eq("url", answer.url).maybeSingle();
      if (error) throw Error(error.message);
      if (!link || link.status !== "pending") { note(row.case, "skipped", "no_longer_pending"); continue; }
      if (!apply) { note(row.case, answer.verdict === "watch" ? "would_watch" : "would_let_go", answer.reason ?? answer.kind); continue; }
      if (answer.verdict === "watch") {
        const added = await db.from("watched_urls").upsert({ url: answer.url, kind: answer.kind ?? "race", status: "active", added_by: "agent", parent_id: link.from_watched_url_id, notes: answer.note?.slice(0, 300) ?? null, next_poll_at: new Date().toISOString() }, { onConflict: "url", ignoreDuplicates: true });
        if (added.error) throw Error(added.error.message);
      }
      const updated = await db.from("discovered_links").update({ status: answer.verdict === "watch" ? "accepted" : "rejected" }).eq("id", link.id).eq("status", "pending");
      if (updated.error) throw Error(updated.error.message);
      note(row.case, answer.verdict === "watch" ? "watching" : "let_go", answer.reason ?? answer.kind);
    }
  }
  console.log("agent_apply " + JSON.stringify({ apply, considered: todo.length + pairs.length + calendars.length + sites.length, ...totals }));
}
main().catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
