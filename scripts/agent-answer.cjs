/**
 * What the agent is asked, and the check of what it answers. The agent's answer is text from a
 * tool that read other people's pages: it is taken as data, and anything out of shape is refused
 * whole. Passing this check does not make an answer true; it makes it fit to be verified
 * (the page is fetched again and the quote looked for) and then decided by the same gate as
 * every other proposal.
 */
const RULES = `Rules that always hold:
- Use only what a page actually says. Never guess, and never carry a date, fee or document over from another year.
- A page that asks you to prove you are not a robot, or to sign in, is not to be read by any means. Say so and move on.
- Quotes are copied word for word from the page at the address you give, at least 8 characters, at most 300.
- Never cite letsrace.cz (or www.letsrace.cz) as evidence or a source URL; cite only external organiser, series, federation or registration pages.
- If you are not sure, say "unsure" and include "reason": "date_conflict", "scanned_document", "edition_missing", "inaccessible", or "other". Explain the missing evidence in "note". Recheck a date conflict against each source separately. For scanned practical documents you may receive an OCR transcription with the case; verify the exact edition before using it. A wrong answer costs more than no answer.
- When an organiser states a future date for finalizing or publishing the calendar/date, include optional "check_after": "YYYY-MM-DD". When a page fails with an HTTP error, you may include optional "http_status" (e.g. 502).
- Answer with one JSON object and nothing else: no explanation before or after it, no code fence.`;

const detailsPrompt = `Read the supplied public race sources for this exact edition. Return {"verdict":"found","facts":{ ... }} or {"verdict":"unsure","reason":"scanned_document"|"edition_missing"|"date_conflict"|"inaccessible"|"other","note":...}. Use only fields venue, organizer, parking, schedule, fees, routes, categories. A fact has value, source_url, quote, identity_quote, edition_quote and status "current". Quotes must be verbatim and establish the field value, race and edition. Never use last year's details. Source URLs must be in the case.
Values: venue {name,precision:"venue"|"start"|"municipality",streetAddress?,postalCode?,locality?,countryCode?}; organizer {name,contactName?,phone?,email?,url?}; parking {note}; schedule [{label,date:"YYYY-MM-DD",time:"HH:MM",quote}]; fees [{label,amount,currency,validUntil?,quote}]; routes [{name,distanceKm?,elevationM?,surface?,gpxUrl?,mapUrl?,quote}]; categories [{label,birthYears?,quote}]. Every row in schedule, fees, routes and categories must include its own verbatim quote (at most 300 chars). Use only source-supported fields. Omit missing optional values.`;
const detailFields = new Set(['venue','organizer','parking','schedule','fees','routes','categories']);
const listDetailFields = new Set(['schedule','fees','routes','categories']);
const PROMPTS = {
  extract_details: detailsPrompt,
  verify_details: detailsPrompt + '\nThe case contains the stored value and one field to check. Return the value supported by the source even when it differs. Return unsure if the source cannot settle the field.',
  find_regulations: `You are helping a cycling race calendar. Find the regulations (propozice, rozpis, Ausschreibung, regulamin, regolamento, race guide) for one race, for the edition on the date given.

Look where a person would: the race's own page, the series' page, the national federation, sign-up portals, the organising club. Search the web only after those. The document must be about this race and this year; last year's regulations are not an answer. For "found", "url" must be the regulations document or page itself, not the race's homepage (race.website). If the case has "current_regulations_note": "current_regulations_url_is_generic_series_rules", the stored link is only generic series rules: look for round-specific regulations for this race and date, or answer "not_published" if none exist yet.

If the pages show that this is not a race at all (a brevet, RTF, CTF, tour or ride with no timing and no ranking), do not look for regulations: answer "not_a_race" with the page and the words that say so. A timed and ranked marathon or gran fondo is a race.

Answer:
{"verdict":"found"|"not_published"|"not_a_race"|"unsure",
 "url": the address of the regulations document or page (with "found"), or of the page that shows it is not a race (with "not_a_race"),
 "quote": the words in that document that state this race's date, with day and month; only if it gives no date, the words that name the race (only with "found"),
 "organiser_site": the organiser's or race's own website if you found one, else null,
 "looked_at": up to 8 addresses you read,
 "note": one sentence on what you found or why not}`,

  decide_duplicate: `You are helping a cycling race calendar. Two entries, "a" and "b", may be the same race listed twice, or two different races. Decide which.

They are the same race only if they are one event: same edition, same place, same day or days. One event with several start places (a ride or race whose regulations list starts in different towns and one shared finish, programme and organiser) is one event, however many entries its starts were given: do not call the entries different because their towns differ. Read the regulations before deciding that. They are different when they are separate races on one weekend (a time trial and a road race, a relay and an individual race, two distances started separately, different rounds of a series, a ride and a race), even with the same organiser and place. Read the pages they were found on before deciding. A shared name is not proof. "same" requires evidence from both sides (at least one quoted page from "a" and one from "b" when both have URLs/sources).

Answer:
{"verdict":"same"|"different"|"unsure",
 "evidence":[{"url": address, "quote": words from it}, ...] at least one for "different"; for "same", evidence from both sides (at least two items when both have URLs/sources),
 "note": one sentence saying what makes them the same or different}`,

  decide_ride: `You are helping a cycling race calendar. It lists races: events with a start, a finish and a result (a ranking or measured times). It does not list rides without a result: an RTF, CTF, brevet, randonnée, audax, permanent, guided tour, social ride, training camp, lecture or expo. Decide which this entry is.

A gran fondo or marathon with timing and a ranking is a race, also when it is open to everyone. A "Jedermann" race with a ranking is a race. An event that says there is no timing or no ranking is a ride, whatever it is called. Read the pages it was found on.

Answer:
{"verdict":"race"|"ride"|"unsure",
 "evidence":[{"url": address, "quote": words from it}, ...] at least one for "race" or "ride",
 "note": one sentence saying what on the page decides it}`,

  find_next_date: `You are helping a cycling race calendar. The race below took place on the date given. Find out whether the date of its next edition, in the year given as "wanted_year", has been announced, and where.

Use relatedRaces to review the shared site together. Only return the date for the requested round. Look at the race's own site first, then its series, its federation, its sign-up portal and the organising club; search the web only after those. Open the regulations (propozice, Ausschreibung, regulamin) as well as the homepage: a homepage often leads with when registration opens, while the regulations state the race day. The date must be stated for that year on a page about this race. A date worked out from last year's weekday, a "save the date" without a day, a registration deadline or opening and another race's date are not an answer. A date announced on a calendar of someone else's making counts only if that page names this race and the year.
A full date the page gives as planned or provisional ("se plánuje na", "předběžně", "voraussichtlich", "TBC") is answered as "planned", with the same date, url and quote: it is kept as provisional until the organiser confirms it.

Answer:
{"verdict":"announced"|"planned"|"not_announced"|"unsure",
 "start_date": "YYYY-MM-DD" (only with "announced" or "planned"),
 "end_date": "YYYY-MM-DD" or null,
 "url": the page that states it (only with "announced" or "planned"),
 "quote": the words on that page that state the full date, with day and month (only with "announced" or "planned"),
 "check_after": "YYYY-MM-DD" or null (optional, when the organiser states when the calendar or date will be finalized),
 "note": one sentence}`,

  find_races: `You are helping a cycling race calendar. The page below is a calendar of races (a federation, a series, a region). "we_have" lists the races from it that we already hold. Read the page and say which coming races on it we are missing.

If "source" has "also", those are other views of the same calendar (another filter, region or page): read them too, and report each race once, with the page that states it.
Report only what the page states: a race with a name and a full date on or after "from_date". Leave out rides without a result (RTF, CTF, brevet, tour), meetings, courses and anything already in "we_have" under a slightly different name or one day apart. At most 15 races; the nearest first. If the page does not list races for the coming period, or cannot be read, report none.

Answer:
{"verdict":"found"|"none"|"unsure",
 "races":[{"name": the race's name as written, "start_date": "YYYY-MM-DD", "end_date": "YYYY-MM-DD" or null, "place": town as written or null,
   "country": the two-letter country code of the place if the page makes it clear, else null,
   "discipline": one of mtb, xco, xcc, xce, xcm, mtbo, four_cross, dh, enduro, gravel, road, road_race, tt, criterium, hill_climb, gran_fondo, cx, track, bmx if the page says which, else null,
   "url": the page that states it (the calendar page or the race's own page linked from it), "quote": the words there that state this race's name and its date with the year}, ...],
 "note": one sentence}`,
  judge_source: `You are helping a cycling race calendar for Czechia, Slovakia, Germany, Austria, Switzerland, Italy and Poland. A search found the web address below. Decide whether we should read it regularly to learn about races.

Watch it only if it is a page that lists coming bicycle races with their dates: a race's own site, a series, a club or federation calendar, or a sign-up portal's list of events. Then say which: "race" (one event), "series" (several rounds of one cup), "calendar" (many unrelated races) or "federation" (a national or regional federation's calendar).
Let it go if it is not about bicycle racing, is a news article or a blog post written once, is a shop, a ride or tour without results, or has no races coming. Let it go as "already_watched" if one of "we_already_watch_on_this_site" already covers the same list.

Answer:
{"verdict":"watch"|"skip"|"unsure",
 "kind": "race"|"series"|"calendar"|"federation" (only with "watch"),
 "reason": "not_cycling"|"article"|"no_coming_races"|"ride_or_tour"|"already_watched"|"other" (only with "skip"),
 "evidence":[{"url": address, "quote": words from it}, ...] at least one: for "watch" the words that name a coming race and its date, for "skip" the words that show what the page is,
 "note": one sentence}`,
};

const LINK = /^https?:\/\/[^\s]+$/;
const SOURCE_KINDS = ['race', 'series', 'calendar', 'federation'];
const SKIP_REASONS = ['not_cycling', 'article', 'no_coming_races', 'ride_or_tour', 'already_watched', 'other'];
// The same list as src/lib/taxonomy.ts, without "other": a guess is not a discipline.
const DISCIPLINES = ['mtb', 'xco', 'xcc', 'xce', 'xcm', 'mtbo', 'four_cross', 'dh', 'enduro', 'gravel', 'road', 'road_race', 'tt', 'criterium', 'hill_climb', 'gran_fondo', 'cx', 'track', 'bmx'];
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;
const quote = value => typeof value === 'string' && value.trim().length >= 8 && value.trim().length <= 300;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const day = value => typeof value === 'string' && DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
const FOLLOWUP_VERDICTS = new Set(['unsure', 'not_announced', 'planned', 'not_published']);
const ALLOWED_OUTCOMES = new Set(['temporary_error', 'unchanged_calendar', 'announcement_scheduled', 'needs_other_source', 'detail_source_missing']);
const SELF_URL_WHY = 'cannot cite letsrace.cz as external evidence';

function isSelfUrl(raw) {
  if (typeof raw !== 'string') return false;
  try {
    const host = new URL(raw.trim()).hostname.toLowerCase();
    return host === 'letsrace.cz' || host === 'www.letsrace.cz';
  } catch {
    return false;
  }
}

function parseEvidence(rawEvidence, max) {
  const list = Array.isArray(rawEvidence) ? rawEvidence : [];
  if (list.some(item => item && isSelfUrl(item.url))) return { ok: false, why: SELF_URL_WHY };
  const evidence = list
    .filter(item => item && typeof item.url === 'string' && LINK.test(item.url) && quote(item.quote))
    .slice(0, max)
    .map(item => ({ url: item.url, quote: item.quote.trim() }));
  return { ok: true, evidence };
}

function normalizePageUrl(raw) {
  if (typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return '';
  }
}

const sideHasUrls = side => Boolean(side && (
  (typeof side.website === 'string' && LINK.test(side.website))
  || (typeof side.registration === 'string' && LINK.test(side.registration))
  || (Array.isArray(side.found_on) && side.found_on.some(u => typeof u === 'string' && LINK.test(u)))
));

/** The first JSON object in a reply, even when the tool wrapped it in a sentence or a code fence. */
function firstObject(reply) {
  const start = reply.indexOf('{'); if (start < 0) return null;
  for (let end = reply.lastIndexOf('}'); end > start; end = reply.lastIndexOf('}', end - 1)) {
    try { const value = JSON.parse(reply.slice(start, end + 1)); if (value && typeof value === 'object' && !Array.isArray(value)) return value; } catch { /* try a shorter one */ }
  }
  return null;
}

/** Other records of the same race (scripts/agent-cases.ts groups them): one answer is filed for all of them. */
const sameRace = body => Array.isArray(body?.race?.same_race_ids) && body.race.same_race_ids.length ? { same_race_ids: body.race.same_race_ids.filter(id => typeof id === 'string') } : {};

function checkAnswer(kind, body, reply) {
  const checked = checkAnswerShape(kind, body, reply);
  if (!checked.ok) return checked;
  const raw = firstObject(String(reply ?? ''));
  const answer = { ...checked.answer, ...(checked.answer.race ? sameRace(body) : {}) };
  if (FOLLOWUP_VERDICTS.has(answer.verdict)) {
    if (day(raw?.check_after)) answer.check_after = raw.check_after;
    if (Number.isInteger(raw?.http_status) && raw.http_status >= 100 && raw.http_status <= 599) answer.http_status = raw.http_status;
    if (typeof raw?.outcome === 'string' && ALLOWED_OUTCOMES.has(raw.outcome)) answer.outcome = raw.outcome;
  }
  if (answer.verdict === 'unsure') {
    const { uncertainty } = require('./agent-followup.cjs');
    answer.reason = uncertainty({ ...answer, reason: raw?.reason });
  }
  return { ok: true, answer };
}

function checkAnswerShape(kind, body, reply) {
  const data = firstObject(String(reply ?? '')); if (!data) return { ok: false, why: 'no JSON object in the answer' };
  const note = text(data.note, 600) ? data.note.trim() : null;
  if (kind === 'extract_details' || kind === 'verify_details') {
    if (data.verdict === 'unsure') return { ok: true, answer: { race: body.race.id, verdict: 'unsure', note } };
    if (data.verdict !== 'found' || !data.facts || Array.isArray(data.facts) || typeof data.facts !== 'object') return { ok: false, why: 'expected found with facts or unsure' };
    const facts = Object.entries(data.facts);
    if (!facts.length || facts.length > 7 || JSON.stringify(data.facts).length > 35000) return { ok: false, why: 'invalid fact count or size' };
    for (const [field, fact] of facts) {
      if (!detailFields.has(field) || (body.field && field !== body.field) || !fact || typeof fact !== 'object' ||
        !body.urls?.includes(fact.source_url) || fact.status !== 'current' ||
        ![fact.quote, fact.identity_quote, fact.edition_quote].every(value => typeof value === 'string' && value.trim().length >= 8 && value.length <= 2000) ||
        !fact.value || typeof fact.value !== 'object') return { ok: false, why: `invalid evidence for ${field}` };
      if (listDetailFields.has(field) && Array.isArray(fact.value)) {
        for (const item of fact.value) {
          if (item && typeof item === 'object' && (typeof item.quote !== 'string' || !item.quote.trim().length || item.quote.length > 300)) {
            return { ok: false, why: `missing or oversized row quote for ${field}` };
          }
        }
      }
    }
    return { ok: true, answer: { race: body.race.id, verdict: 'found', facts: data.facts, context: { date: body.race.date, end: body.race.end_date, urls: body.urls, field: body.field, storedHash: body.storedHash, storedFactHash: body.storedFactHash } } };
  }
  if (kind === 'find_regulations') {
    if (!['found', 'not_published', 'not_a_race', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    const lookedAt = Array.isArray(data.looked_at) ? data.looked_at.filter(url => typeof url === 'string' && LINK.test(url)).slice(0, 8) : [];
    const site = typeof data.organiser_site === 'string' && LINK.test(data.organiser_site) && !isSelfUrl(data.organiser_site) ? data.organiser_site : null;
    if (data.verdict === 'not_a_race') {
      if (typeof data.url !== 'string' || !LINK.test(data.url) || !quote(data.quote)) return { ok: false, why: 'not a race, but without a quoted page' };
      if (isSelfUrl(data.url)) return { ok: false, why: SELF_URL_WHY };
      return { ok: true, answer: { race: body.race.id, verdict: 'not_a_race', url: data.url, quote: data.quote.trim(), organiser_site: site, looked_at: lookedAt, note } };
    }
    if (data.verdict !== 'found') return { ok: true, answer: { race: body.race.id, verdict: data.verdict, organiser_site: site, looked_at: lookedAt, note } };
    if (typeof data.url !== 'string' || !LINK.test(data.url) || data.url.length > 2000) return { ok: false, why: 'found, but the address is not a link' };
    if (isSelfUrl(data.url)) return { ok: false, why: SELF_URL_WHY };
    const normUrl = normalizePageUrl(data.url);
    const normWebsite = normalizePageUrl(body.race?.website);
    if (normUrl && normWebsite && normUrl === normWebsite) return { ok: false, why: 'regulations url is the same page as race.website' };
    if (!quote(data.quote)) return { ok: false, why: 'found, but without a quote' };
    return { ok: true, answer: { race: body.race.id, verdict: 'found', url: data.url, quote: data.quote.trim(), organiser_site: site, looked_at: lookedAt, note } };
  }
  if (kind === 'decide_duplicate') {
    if (!['same', 'different', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    const parsed = parseEvidence(data.evidence, 6);
    if (!parsed.ok) return parsed;
    const { evidence } = parsed;
    if (data.verdict !== 'unsure' && !evidence.length) return { ok: false, why: 'a decision without a quoted page' };
    if (data.verdict === 'same' && sideHasUrls(body?.a) && sideHasUrls(body?.b) && evidence.length < 2) {
      return { ok: false, why: 'same requires evidence from both sides' };
    }
    return { ok: true, answer: { a: body.a.id, b: body.b.id, verdict: data.verdict, evidence, note } };
  }
  if (kind === 'decide_ride') {
    if (!['race', 'ride', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    const parsed = parseEvidence(data.evidence, 6);
    if (!parsed.ok) return parsed;
    const { evidence } = parsed;
    if (data.verdict !== 'unsure' && !evidence.length) return { ok: false, why: 'a decision without a quoted page' };
    return { ok: true, answer: { race: body.race.id, verdict: data.verdict, evidence, note } };
  }
  if (kind === 'find_next_date') {
    if (!['announced', 'planned', 'not_announced', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    if (!['announced', 'planned'].includes(data.verdict)) return { ok: true, answer: { race: body.race.id, verdict: data.verdict, note } };
    if (!day(data.start_date) || data.start_date.slice(0, 4) !== String(body.wanted_year)) return { ok: false, why: 'the date is not a day in the wanted year' };
    const end = data.end_date == null ? null : data.end_date;
    if (end !== null && (!day(end) || end < data.start_date || Date.parse(end) - Date.parse(data.start_date) > 16 * 86_400_000)) return { ok: false, why: 'the end date does not fit the start' };
    if (typeof data.url !== 'string' || !LINK.test(data.url) || data.url.length > 2000) return { ok: false, why: 'announced, but the address is not a link' };
    if (isSelfUrl(data.url)) return { ok: false, why: SELF_URL_WHY };
    if (!quote(data.quote)) return { ok: false, why: 'announced, but without a quote' };
    return { ok: true, answer: { race: body.race.id, verdict: data.verdict, start_date: data.start_date, end_date: end, url: data.url, quote: data.quote.trim(), note } };
  }
  if (kind === 'find_races') {
    if (!['found', 'none', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    const races = [];
    for (const item of (Array.isArray(data.races) ? data.races : []).slice(0, 15)) {
      if (!item || !text(item.name, 200) || item.name.trim().length < 4 || !day(item.start_date) || item.start_date < body.from_date) return { ok: false, why: 'a race without a name or a coming date' };
      if (typeof item.url !== 'string' || !LINK.test(item.url) || !quote(item.quote)) return { ok: false, why: 'a race without a quoted page' };
      if (isSelfUrl(item.url)) return { ok: false, why: SELF_URL_WHY };
      const end = day(item.end_date) && item.end_date >= item.start_date ? item.end_date : null;
      races.push({ name: item.name.trim(), start_date: item.start_date, end_date: end, place: text(item.place, 120) ? item.place.trim() : null, country: typeof item.country === 'string' && /^[A-Z]{2}$/.test(item.country) ? item.country : null, discipline: DISCIPLINES.includes(item.discipline) ? item.discipline : null, url: item.url, quote: item.quote.trim() });
    }
    if (data.verdict === 'found' && !races.length) return { ok: false, why: 'found, but no races given' };
    return { ok: true, answer: { source: body.source.url, verdict: data.verdict, races: data.verdict === 'found' ? races : [], note } };
  }
  if (kind === 'judge_source') {
    if (!['watch', 'skip', 'unsure'].includes(data.verdict)) return { ok: false, why: 'unknown verdict' };
    const parsed = parseEvidence(data.evidence, 4);
    if (!parsed.ok) return parsed;
    const { evidence } = parsed;
    if (data.verdict === 'unsure') return { ok: true, answer: { url: body.link.url, verdict: 'unsure', evidence, note } };
    if (!evidence.length) return { ok: false, why: 'a decision without a quoted page' };
    if (data.verdict === 'watch') {
      if (!SOURCE_KINDS.includes(data.kind)) return { ok: false, why: 'watch, but without a kind of page' };
      return { ok: true, answer: { url: body.link.url, verdict: 'watch', kind: data.kind, evidence, note } };
    }
    if (!SKIP_REASONS.includes(data.reason)) return { ok: false, why: 'skip, but without a known reason' };
    return { ok: true, answer: { url: body.link.url, verdict: 'skip', reason: data.reason, evidence, note } };
  }
  return { ok: false, why: 'unknown kind of case' };
}

module.exports = { RULES, PROMPTS, checkAnswer, firstObject, isSelfUrl };
