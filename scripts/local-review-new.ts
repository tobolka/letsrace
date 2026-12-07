/**
 * Second step after `local-sync.cjs plan`: move new races that fail the last checks,
 * and everything written for them, from the change set to the review file.
 *
 *   node scripts/with-node.cjs ./node_modules/tsx/dist/cli.mjs scripts/local-review-new.ts --plan=DIR [--work=DB] [--only-new-races]
 *
 * --only-new-races leaves in the change set just the new races that passed, with their
 * places, sources and evidence. A date not found again on the source is noted, not a stop:
 * calendars built by script show it only to the reader that already read them.
 *
 * Reads only the local copy and the plan's own files.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { radsportEventToParsed, radsportRideJudgement } from "../src/lib/watcher/extractors/radsport";
import { load } from "cheerio";
import { fetchPage } from "../src/lib/watcher/http";
import { mapPool } from "../src/lib/watcher/pool";
import { pageAsText } from "../src/lib/watcher/extractors/llm-calendar";
import { quoteStatesDate } from "../src/lib/catalog/quoted-date";
import { newRaceProblems, pairKey, type KnownRace, type NewRace, type Place } from "../src/lib/local-pass/new-race-check";
import { resolveSeriesSlugCollisions as resolveSeriesSlugCollisionsUntyped } from "./local-sync.cjs";

export type Change = {
  tab: string;
  op: string;
  pk: { id?: string; event_id?: string; series_id?: string };
  owner?: string;
  after?: Record<string, unknown>;
  before?: Record<string, unknown>;
  heldBecause?: string[];
};
export type TargetSeries = { id: string; slug: string };

export function resolveSeriesSlugCollisions(
  changes: Change[],
  targetSeries: TargetSeries[],
): { changes: Change[]; remappedSeries: Map<string, string>; droppedSeriesInserts: number } {
  return resolveSeriesSlugCollisionsUntyped(changes, targetSeries);
}

export function partitionReviewedChanges(params: {
  changes: Change[];
  targetSeries: TargetSeries[];
  onlyNew: boolean;
  readyIds: ReadonlySet<string>;
  readyPlaces: ReadonlySet<string | null>;
  reasons: ReadonlyMap<string | undefined, string[]>;
  droppedIds: ReadonlySet<string>;
}): { send: Change[]; held: Change[]; remappedSeries: Map<string, string>; droppedSeriesInserts: number } {
  const { changes: resolvedChanges, remappedSeries, droppedSeriesInserts } = resolveSeriesSlugCollisions(params.changes, params.targetSeries);
  const eventOf = (change: Change) => change.owner ?? (change.tab === "public.events" ? change.pk.id : (change.after ?? change.before)?.event_id as string | undefined);
  const primary = new Map(resolvedChanges.filter(c => c.tab === "public.events" && c.op === "insert").map(c => [c.pk.id, c.after?.series_id]));
  const readySeries = new Set(resolvedChanges.filter(c => c.tab === "public.events" && params.readyIds.has(c.pk.id ?? "")).map(c => c.after?.series_id));
  for (const c of resolvedChanges) if (c.tab === "public.event_series" && params.readyIds.has(eventOf(c) ?? "")) readySeries.add(c.after?.series_id);
  const send: Change[] = [], held: Change[] = [];
  for (const change of resolvedChanges) {
    const problems = params.reasons.get(eventOf(change) ?? "");
    if (params.onlyNew && change.tab === "public.event_series" && change.op === "insert" && primary.get(eventOf(change)) === change.after?.series_id) continue; // Created by the event's own trigger.
    if (problems) {
      if (!params.droppedIds.has(eventOf(change) ?? "")) held.push({ ...change, heldBecause: problems });
    } else if (
      !params.onlyNew
      || params.readyIds.has(eventOf(change) ?? "") && change.op === "insert"
      || change.tab === "public.locations" && change.op === "insert" && params.readyPlaces.has(change.pk.id ?? null)
      || params.onlyNew && change.tab === "public.series" && change.op === "insert" && readySeries.has(change.pk.id)
    ) {
      send.push(change);
    }
  }
  return { send, held, remappedSeries, droppedSeriesInserts };
}

export type SourceRow = { id: string; url: string; kind: string; status: string; added_by: string | null; notes: string | null };
export type SourcePathResult = { problem: string } | { use: string; carry?: SourceRow };

const isEvidenceOnlySource = (row: SourceRow) => row.added_by === "pipeline_review" || row.added_by === "owner_request";
const isCarriableSource = (row: SourceRow) => (row.added_by === "pipeline_review" && row.status === "paused") || row.added_by === "owner_request";

/**
 * Resolve how a race's watched_url reaches the target: already on target by ID, remapped by
 * matching URL on target, or carried as a paused evidence-only row. Anything else waits.
 */
export function createSourcePathResolver(onTarget: ReadonlyMap<string, SourceRow> | null, hereAll: ReadonlyMap<string, SourceRow>) {
  const onTargetByUrl = new Map([...(onTarget?.values() ?? [])].map(row => [row.url, row]));
  return (id: string): SourcePathResult => {
    const there = onTarget?.get(id);
    if (there) return there.status === "active" || isEvidenceOnlySource(there) ? { use: id } : { problem: "source_paused_on_server" };
    const local = hereAll.get(id);
    if (!local) return { problem: "source_not_in_target_catalogue" };
    const sameUrl = onTargetByUrl.get(local.url);
    if (!sameUrl) return isCarriableSource(local) ? { use: id, carry: local } : { problem: "source_not_in_target_catalogue" };
    return sameUrl.status === "active" || isEvidenceOnlySource(sameUrl) ? { use: sameUrl.id } : { problem: "source_paused_on_server" };
  };
}

/**
 * Remap/carry watched_urls for outgoing event_sources and hold any event whose source still
 * references a watched_url_id absent from both target and carried inserts.
 */
export function resolveAndValidateEventSources(params: {
  send: Change[];
  held: Change[];
  onTarget: ReadonlyMap<string, SourceRow> | null;
  sourcePath: (id: string) => SourcePathResult;
}): { send: Change[]; held: Change[]; sources: Change[] } {
  if (!params.onTarget) return { send: params.send, held: params.held, sources: [] };
  const eventOf = (change: Change) => change.owner ?? (change.tab === "public.events" ? change.pk.id : (change.after ?? change.before)?.event_id as string | undefined);
  const carried = new Map<string, SourceRow>();
  const blockedEvents = new Map<string, string>();
  const resolvedSend: Change[] = [];

  for (const change of params.send) {
    if (change.tab !== "public.event_sources" || !change.after?.watched_url_id) {
      resolvedSend.push(change);
      continue;
    }
    const path = params.sourcePath(String(change.after.watched_url_id));
    if ("problem" in path) {
      const eventId = eventOf(change);
      if (eventId && !blockedEvents.has(eventId)) blockedEvents.set(eventId, path.problem);
      resolvedSend.push(change);
      continue;
    }
    const nextChange = path.use !== change.after.watched_url_id
      ? { ...change, after: { ...change.after, watched_url_id: path.use } }
      : change;
    if (path.carry) carried.set(path.use, path.carry);
    resolvedSend.push(nextChange);
  }

  const validWatchedIds = new Set<string>([...params.onTarget.keys(), ...carried.keys()]);
  for (const change of resolvedSend) {
    if (change.tab !== "public.event_sources" || !change.after?.watched_url_id) continue;
    if (validWatchedIds.has(String(change.after.watched_url_id))) continue;
    const eventId = eventOf(change);
    if (eventId && !blockedEvents.has(eventId)) blockedEvents.set(eventId, "source_not_in_target_catalogue");
  }

  const finalSend: Change[] = [];
  const nextHeld = [...params.held];
  const usedCarried = new Set<string>();
  for (const change of resolvedSend) {
    const eventId = eventOf(change);
    const problem = eventId ? blockedEvents.get(eventId) : undefined;
    if (problem) {
      nextHeld.push({ ...change, heldBecause: [problem] });
    } else {
      finalSend.push(change);
      if (change.tab === "public.event_sources" && change.after?.watched_url_id && carried.has(String(change.after.watched_url_id))) {
        usedCarried.add(String(change.after.watched_url_id));
      }
    }
  }

  const sources: Change[] = [...carried.values()]
    .filter(row => usedCarried.has(row.id))
    .map(row => ({
      tab: "public.watched_urls",
      op: "insert",
      pk: { id: row.id },
      after: { id: row.id, url: row.url, kind: row.kind, status: "paused", added_by: row.added_by, notes: row.notes },
    }));
  finalSend.unshift(...sources);
  return { send: finalSend, held: nextHeld, sources };
}

const PSQL = `${process.env.LOCAL_PG_BIN ?? "/opt/homebrew/opt/postgresql@17/bin"}/psql`;

/** Is a radsport listing a ride its own organiser text settles? Read when the race is held as a ride. */
async function radsportRideSettled(url: string): Promise<boolean> {
  const id = /^https?:\/\/(?:www\.)?radsport-events\.de\/events\/(\d+)(?:[/?#]|$)/i.exec(url)?.[1];
  if (!id) return false;
  try {
    const response = await fetch(`https://api.radsport-events.de/api/v1/events/${id}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) return false;
    const event = await response.json();
    return String(event.id) === id && radsportRideJudgement(event).kind === "ride";
  } catch { return false; }
}

async function main() {
const given = process.argv.find(value => value.startsWith("--plan="))?.slice(7);
if (!given) throw Error("Use --plan=DIR");
const directory: string = given;
const parse = (file: string) => readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as Change);
const rawChanges = parse(join(directory, "changes.ndjson"));

const catalogue = JSON.parse(execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", process.argv.find(value => value.startsWith("--work="))?.slice(7) ?? "letsrace", "-qAt", "-c",
  `select coalesce(json_agg(json_build_object('id', e.id, 'name', e.name, 'start_date', e.start_date, 'end_date', e.end_date, 'slug', e.slug, 'disciplines', e.disciplines, 'website_url', e.website_url, 'visibility', e.visibility,
    'place', json_build_object('municipality', l.municipality, 'name', l.name, 'country_code', l.country_code, 'lat', l.lat, 'lng', l.lng))), '[]')
   from public.events e left join public.locations l on l.id = e.location_id where e.start_date >= current_date - 2`],
  { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, LC_ALL: "en_US.UTF-8", NODE_OPTIONS: "" } })) as (KnownRace & { visibility: string })[];

// Two new records of one race must not both pass, so new races are compared with each other too.
const target = process.argv.find(value => value.startsWith("--catalogue="))?.slice(12);
if (target && !/^letsrace_[a-z0-9_]+$/.test(target)) throw Error("Invalid local catalogue name");
const live = target ? JSON.parse(execFileSync(PSQL, ["-h","127.0.0.1","-p","54329","-U","postgres","-d",target,"-qAt","-c", `select coalesce(json_agg(json_build_object('id',e.id,'name',e.name,'start_date',e.start_date,'end_date',e.end_date,'slug',e.slug,'disciplines',e.disciplines,'website_url',e.website_url,'visibility',e.visibility,'place',json_build_object('municipality',l.municipality,'name',l.name,'country_code',l.country_code,'lat',l.lat,'lng',l.lng))),'[]') from public.events e left join public.locations l on l.id=e.location_id where e.start_date>=current_date-2`], {encoding:"utf8",maxBuffer:2**30,env:{...process.env,LC_ALL:"en_US.UTF-8",NODE_OPTIONS:""}})) as typeof catalogue : [];
const targetSlugs = new Set<string>(target ? (JSON.parse(execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", target, "-qAt", "-c", "select coalesce(json_agg(slug), '[]') from public.events where slug is not null"], { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, LC_ALL: "en_US.UTF-8", NODE_OPTIONS: "" } })) as string[]) : []);
const targetSeries: TargetSeries[] = target ? (JSON.parse(execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", target, "-qAt", "-c", "select coalesce(json_agg(json_build_object('id', id, 'slug', slug)), '[]') from public.series where slug is not null"], { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, LC_ALL: "en_US.UTF-8", NODE_OPTIONS: "" } })) as TargetSeries[]) : [];
const { changes, droppedSeriesInserts } = resolveSeriesSlugCollisions(rawChanges, targetSeries);
const inserted = new Map<string | undefined, Place>(changes.filter(change => change.tab === "public.locations" && change.op === "insert").map(change => [change.pk.id, change.after as Place]));
const fromCopy = new Map(catalogue.map(row => [row.id, row.place]));
// A hidden or unpublished record still represents an existing race. Publishing
// a second ID would bypass the operator's earlier decision about that record.
const known = [...new Map([...catalogue,...live].map(row=>[row.id,row])).values()];
const readSources = (database: string, where = "true") => JSON.parse(execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "54329", "-U", "postgres", "-d", database, "-qAt", "-c", `select coalesce(json_agg(json_build_object('id',id,'url',url,'kind',kind,'status',status,'added_by',added_by,'notes',notes)),'[]') from public.watched_urls where ${where}`], { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, NODE_OPTIONS: "" } })) as SourceRow[];
const onTarget = target ? new Map(readSources(target).map(row => [row.id, row])) : null;
const hereAll = new Map(readSources(process.argv.find(value => value.startsWith("--work="))?.slice(7) ?? "letsrace").map(row => [row.id, row]));
const sourcePath = createSourcePathResolver(onTarget, hereAll);
const sourced = new Set(changes.filter(change => change.tab === "public.event_sources" && change.op === "insert").map(change => change.owner ?? change.after?.event_id));
/**
 * A new race here whose own source row (the same watched address and the same id there) already
 * belongs to a race on the server is that race, made on the server first (by hand, or by an earlier
 * send this copy has not caught up with). It is not a possible double for the agent to judge.
 */
const sourceKey = (watched: unknown, external: unknown) => `${String(watched)}|${String(external)}`;
const onServerBySource = new Set<string>(target ? (JSON.parse(execFileSync(PSQL, ["-h","127.0.0.1","-p","54329","-U","postgres","-d",target,"-qAt","-c",
  "select coalesce(json_agg(watched_url_id::text||'|'||external_id),'[]') from public.event_sources x join public.events e on e.id=x.event_id where x.watched_url_id is not null and x.external_id is not null and e.start_date>=current_date-2"],
  { encoding: "utf8", maxBuffer: 2 ** 30, env: { ...process.env, NODE_OPTIONS: "" } })) as string[]) : []);
const madeOnServer = new Set(changes.filter(change => change.tab === "public.event_sources" && change.op === "insert" && onServerBySource.has(sourceKey(change.after?.watched_url_id, change.after?.external_id)))
  .map(change => change.owner ?? change.after?.event_id));
const today = new Date().toLocaleDateString("en-CA", { timeZone: "Europe/Prague" });
// Pairs judged to be two different races, each with quoted pages that were found there again.
const separateFile = process.argv.find(value => value.startsWith("--separate="))?.slice(11);
const racesFile = process.argv.find(value => value.startsWith("--races="))?.slice(8);
const confirmedRaces = new Set<string>(racesFile && existsSync(racesFile) ? (JSON.parse(readFileSync(racesFile, "utf8")) as { id: string }[]).map(item => item.id) : []);
const separate = new Set<string>(separateFile && existsSync(separateFile) ? (JSON.parse(readFileSync(separateFile, "utf8")) as { a: string; b: string }[]).map(pair => pairKey(pair.a, pair.b)) : []);

/** Read the source again and require the date on it, not just a row claiming to come from it. */
const rideSources = new Set<string>(), settledRideSources = new Set<string>();
async function dateIsOnSource(url: string, date: string) {
  try {
    const radsport = /^https?:\/\/(?:www\.)?radsport-events\.de\/events\/(\d+)(?:[/?#]|$)/i.exec(url);
    if(radsport){
      const response=await fetch(`https://api.radsport-events.de/api/v1/events/${radsport[1]}`,{signal:AbortSignal.timeout(15000)});
      if(!response.ok)return false;
      const event=await response.json();if(String(event.id)!==radsport[1])return false;
      const parsed=radsportEventToParsed(event);
      // A ride the listing itself settles (BREVET, RTF, "kein Wettrennen") goes out as a ride; an unsure one waits.
      if(parsed?.eventType==='ride'){if(radsportRideJudgement(event).kind==='ride')settledRideSources.add(url);else rideSources.add(url);}
      return parsed?.startDate===date;
    }
    const page = await fetchPage(url, { fresh: true, timeoutMs: 20_000, retries: 1 });
    if (page.status !== 200) return false;
    // A federation's race date is not its separate registration window.
    if (/members\.federciclismo\.it\/race\/detail\//i.test(url)) {
      const $ = load(page.html);
      const value = $(".lblBlock").filter((_, el) => /^Data\s*:/i.test($(el).text().trim())).first().text().replace(/^Data\s*:/i, "");
      return quoteStatesDate(value, date);
    }
    return quoteStatesDate(pageAsText(page.html, url).text, date) || quoteStatesDate(page.html, date);
  } catch { return false; }
}
const sourceUrls = new Map(changes.filter(change => change.tab === "public.event_sources" && change.op === "insert").map(change => [change.owner ?? change.after?.event_id as string, change.after?.source_url as string]));

const reasons = new Map<string | undefined, string[]>();
const summary: Record<string, number> = {}, kept: { name: string; date: string; place: string | null; country: string | null; source: string | null; dateSeenOnSource: boolean | null; id: string; location: string | null }[] = [], heldRaces: { name: string; date: string; because: string[]; id: string; source: string | null; place: string | null; country: string | null }[] = [];
// Everything that needs no network first, so a big calendar's races are not re-read one by one.
type Checked = { race: NewRace; place: Place | null | undefined; problems: string[] };
const checked: Checked[] = [];
const dropped: { name: string; date: string; because: string[]; source: string | null; id: string }[] = [], droppedIds = new Set<string>();
for (const change of changes) {
  if (change.tab !== "public.events" || change.op !== "insert") continue;
  const race = change.after as unknown as NewRace;
  const place = fromCopy.get(race.id) ?? (race.location_id ? inserted.get(race.location_id) : null);
  // Already hidden by the collector: it cannot reach the map, so there is nothing to hold.
  const problems = race.visibility === "public" ? newRaceProblems(race, place, known, today, separate) : [];
  // A race must come with the source row that states it, whatever else looks right.
  if (race.visibility === "public" && !sourced.has(race.id)) problems.push("no_source_read_in_this_pass");
  // Already on the server under this very source row: held as that, never as a possible double.
  if (race.visibility === "public" && madeOnServer.has(race.id)) { const at = problems.indexOf("may_already_be_listed"); if (at >= 0) problems.splice(at, 1); problems.push("already_on_server"); }
  if (race.visibility === "public" && race.slug && targetSlugs.has(race.slug) && !problems.includes("may_already_be_listed") && !problems.includes("already_on_server")) problems.push("slug_already_on_server");
  if (race.visibility === "public" && onTarget) {
    const links = changes.filter(c=>c.tab==="public.event_sources" && (c.owner ?? c.after?.event_id)===race.id);
    for (const link of links) {
      if (!link.after?.watched_url_id) continue;
      const path = sourcePath(String(link.after.watched_url_id));
      if ("problem" in path) problems.push(path.problem);
    }
  }
  checked.push({ race, place, problems });
}
const dateSeenOn = new Map<string, boolean>();
await mapPool(checked.filter(item => item.race.visibility === "public" && !item.problems.length), 8, async ({ race }) => {
  dateSeenOn.set(race.id, await dateIsOnSource(sourceUrls.get(race.id)!, race.start_date));
});
// Held as a ride only because its name did not settle it: the radsport listing's own text may.
await mapPool(checked.filter(item => item.race.visibility === "public" && item.problems.includes("listed_as_a_ride") && /radsport-events\.de\/events\//.test(sourceUrls.get(item.race.id) ?? "")), 8, async ({ race }) => {
  const url = sourceUrls.get(race.id)!;
  if (await radsportRideSettled(url)) settledRideSources.add(url);
});
const seenBatchSlugs = new Set<string>();
for (const { race, place, problems } of checked) {
  const dateSeen = dateSeenOn.get(race.id) ?? null;
  if(rideSources.has(sourceUrls.get(race.id) ?? ""))problems.push("listed_as_a_ride");
  // Judged a race with a ranking, from its own pages: the source's "ride" label no longer holds it.
  if(confirmedRaces.has(race.id) || race.event_type==="ride" && settledRideSources.has(sourceUrls.get(race.id) ?? ""))for(let i=problems.length-1;i>=0;i--)if(problems[i]==="listed_as_a_ride")problems.splice(i,1);
  if (problems.length) {
    reasons.set(race.id, problems);
    // Nothing for a person to decide: the day is over, or the source itself calls it a ride. Not sent, not held,
    // and written down so it can be looked at and undone.
    if (problems.every(problem => problem === "no_future_date" || problem === "listed_as_a_ride")) {
      droppedIds.add(race.id);
      dropped.push({ name: race.name, date: race.start_date, because: problems, source: sourceUrls.get(race.id) ?? null, id: race.id });
      continue;
    }
    heldRaces.push({ name: race.name, date: race.start_date, because: problems, id: race.id, source: sourceUrls.get(race.id) ?? null, place: place?.municipality ?? place?.name ?? null, country: place?.country_code ?? null });
    for (const problem of problems) summary[problem] = (summary[problem] ?? 0) + 1;
  } else if (race.visibility === "public") {
    if (race.slug && seenBatchSlugs.has(race.slug)) {
      const heldProblems = ["may_already_be_listed"];
      reasons.set(race.id, heldProblems);
      heldRaces.push({ name: race.name, date: race.start_date, because: heldProblems, id: race.id, source: sourceUrls.get(race.id) ?? null, place: place?.municipality ?? place?.name ?? null, country: place?.country_code ?? null });
      summary["may_already_be_listed"] = (summary["may_already_be_listed"] ?? 0) + 1;
    } else {
      if (race.slug) seenBatchSlugs.add(race.slug);
      kept.push({ name: race.name, date: race.start_date, place: place?.municipality ?? place?.name ?? null, country: place?.country_code ?? null, source: sourceUrls.get(race.id) ?? null, dateSeenOnSource: dateSeen, id: race.id, location: race.location_id ?? null });
    }
  }
}

const onlyNew = process.argv.includes("--only-new-races");
const maxNew = Number(process.argv.find(value => value.startsWith("--max-new="))?.slice(10) ?? 100);
if (!Number.isInteger(maxNew) || maxNew < 1 || maxNew > 250) throw Error("Invalid new race batch size");
const selected = kept.sort((a,b)=>a.date.localeCompare(b.date)).slice(0,maxNew);
const readyIds = new Set(selected.map(race => race.id)), readyPlaces = new Set(selected.map(race => race.location));
const partitioned = partitionReviewedChanges({ changes, targetSeries, onlyNew, readyIds, readyPlaces, reasons, droppedIds });
// Sources first, so their races find them in the same send, and never send an orphan watched_url_id.
const { send, held, sources } = resolveAndValidateEventSources({ send: partitioned.send, held: partitioned.held, onTarget, sourcePath });
const body = send.map(change => JSON.stringify(change)).join("\n");
writeFileSync(join(directory, "changes.ndjson"), body);
if (dropped.length) appendFileSync(join(directory, "dropped-races.ndjson"), `${dropped.map(race => JSON.stringify(race)).join("\n")}\n`);
if (held.length) appendFileSync(join(directory, "held-for-review.ndjson"), `\n${held.map(change => JSON.stringify(change)).join("\n")}`);
const planFile = join(directory, "plan.json");
const plan = JSON.parse(readFileSync(planFile, "utf8")) as Record<string, unknown>;
writeFileSync(planFile, JSON.stringify({ ...plan, rows: send.length, sha256: createHash("sha256").update(body).digest("hex"), reviewedAt: new Date().toISOString(), evidenceSources: sources.length, ...(droppedSeriesInserts ? { remappedSeries: droppedSeriesInserts } : {}), newRaces: { ready: selected, held: heldRaces, dropped: dropped.length, reasons: summary, deferredByBatchLimit: kept.length-selected.length } }, null, 2));
console.log(JSON.stringify({ newRacesReady: selected.length, newRacesHeld: heldRaces.length, reasons: summary, rowsToSend: send.length, ...(droppedSeriesInserts ? { remappedSeries: droppedSeriesInserts } : {}) }));
}
const isMain = typeof require !== "undefined" && typeof module !== "undefined" && require.main === module;
if (isMain) main().then(() => process.exit(0)).catch(error => { console.error(error); process.exit(1); });
