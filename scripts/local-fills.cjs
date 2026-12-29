/**
 * Details the Mac found for races already on the server, as a change set for local-sync.cjs.
 *
 * Only a field empty on the server, empty when the Mac's copy was taken (or a race the Mac
 * created after that), and filled on the Mac since. A value the server has since removed was not empty at that moment, so a bad link that
 * someone cleared cannot come back. Nothing here changes a value, a date, a name or a place.
 * The race's manual locks and the target's current values are checked again on arrival.
 */
const { createHash } = require('node:crypto');
const { mkdirSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { psql } = require('./local-sync.cjs');
// The same check the site uses for media (a builder's or a platform's default image is never filled in).
const { isGenericMediaUrl } = require('../src/lib/catalog/generic-media.ts');
const { isNonRegulationDocument } = require('../src/lib/catalog/non-regulations.ts');
const MEDIA_FIELDS = ['og_image_url', 'icon_url'];
/** A field the copy may fill: empty, and not a generic builder or platform image in the Mac's copy. */
const fillable = (field, value) => !isEmpty(value) && !(field === 'regulations_url' && isNonRegulationDocument(value)) && !(MEDIA_FIELDS.includes(field) && isGenericMediaUrl(value));

// regulations_url is not carried here any more: it goes to the server as a proposal through the gate
// (scripts/pipeline2-local-regulations.ts), with the words it rests on. LOCAL_FILL_REGULATIONS=1 brings it back.
const EVENT_FIELDS = ['website_url', 'registration_url', ...(process.env.LOCAL_FILL_REGULATIONS === '1' ? ['regulations_url'] : []), 'results_url', 'class_label', 'competition_type', 'description', 'level', 'uci_class', 'formats', 'registration_opens_at', 'registration_closes_at', 'disciplines', 'facebook_url', 'og_image_url', 'icon_url'];
const SERIES_FIELDS = ['facebook_url', 'og_image_url', 'icon_url'];
/** Categories are one fact: their companions move only with them. */
const AGE_FIELDS = ['age_categories', 'age_confidence', 'audience'];
const AGE_LOCKS = ['categories', 'event_categories', ...AGE_FIELDS];
const LOCATION_FIELDS = ['lat', 'lng', 'geog', 'geocode_query', 'geocode_status'];
const isEmpty = value => value === null || value === undefined || value === '' || (Array.isArray(value) && value.length === 0) || (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 0);
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const normRouteName = name => String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

/** Enrich existing target routes additively with new GPX/map links without overwriting or restoring deleted links. */
function mergeAdditiveRoutes(workFact, knownFact, heldFact) {
  const heldRoutes = Array.isArray(heldFact?.value) ? heldFact.value : null;
  const workRoutes = Array.isArray(workFact?.value) ? workFact.value : null;
  if (!heldRoutes || !workRoutes || !workRoutes.length) return null;
  if (heldFact.editionYear && workFact.editionYear && heldFact.editionYear !== workFact.editionYear) return null;
  const knownRoutes = Array.isArray(knownFact?.value) ? knownFact.value : [];
  const knownByName = new Map(knownRoutes.map(r => [normRouteName(r?.name), r]));
  const knownUrls = new Set(knownRoutes.flatMap(r => [r?.gpxUrl, r?.mapUrl].filter(u => !isEmpty(u))));
  const heldUrls = new Set(heldRoutes.flatMap(r => [r?.gpxUrl, r?.mapUrl].filter(u => !isEmpty(u))));

  let changed = false;
  const merged = heldRoutes.map(route => ({ ...route }));
  const heldByName = new Map(merged.map((r, i) => [normRouteName(r?.name), i]));

  for (const w of workRoutes) {
    if (!w || typeof w !== 'object' || isNonRegulationDocument(w.sourceUrl)) continue;
    const key = normRouteName(w.name);
    if (!key) continue;
    const idx = heldByName.get(key);
    if (idx !== undefined) {
      const targetRoute = merged[idx];
      const baseRoute = knownByName.get(key);
      for (const linkField of ['gpxUrl', 'mapUrl']) {
        const candidate = w[linkField];
        if (isEmpty(candidate) || !isEmpty(targetRoute[linkField])) continue;
        if (!isEmpty(baseRoute?.[linkField]) || knownUrls.has(candidate)) continue;
        targetRoute[linkField] = candidate;
        heldUrls.add(candidate);
        changed = true;
      }
      continue;
    }
    if (knownByName.has(key)) continue;
    const gpx = !isEmpty(w.gpxUrl) && !knownUrls.has(w.gpxUrl) && !heldUrls.has(w.gpxUrl) ? w.gpxUrl : undefined;
    const map = !isEmpty(w.mapUrl) && !knownUrls.has(w.mapUrl) && !heldUrls.has(w.mapUrl) ? w.mapUrl : undefined;
    if (!gpx && !map) continue;
    const nextRoute = { ...w };
    if (gpx) { nextRoute.gpxUrl = gpx; heldUrls.add(gpx); } else delete nextRoute.gpxUrl;
    if (map) { nextRoute.mapUrl = map; heldUrls.add(map); } else delete nextRoute.mapUrl;
    merged.push(nextRoute);
    heldByName.set(key, merged.length - 1);
    changed = true;
  }

  return changed ? { ...heldFact, value: merged } : null;
}

/** Venue, organiser, programme, fees and routes are separate facts: a race with a venue can still gain its programme. Each only where empty in all three senses, and never where someone locked it. */
function practicalFill(work, base, target) {
  const locks = target.locked_fields ?? [];
  if (locks.includes('practical_details')) return null;
  const held = target.practical_details ?? {}, known = base.practical_details ?? {}, added = {};
  for (const [field, fact] of Object.entries(work.practical_details ?? {})) {
    // Never forward a false source or split a document list away from its original evidence.
    if (isNonRegulationDocument(fact?.sourceUrl) || (Array.isArray(fact?.value) && fact.value.some(item =>
      isNonRegulationDocument(item?.sourceUrl) || (field === 'documents' && isNonRegulationDocument(item?.url))))) continue;
    if (locks.includes(`practical.${field}`)) continue;
    if (!isEmpty(fact) && isEmpty(known[field]) && isEmpty(held[field])) added[field] = fact;
    else if (field === 'routes' && !isEmpty(fact) && !isEmpty(held.routes)) {
      const merged = mergeAdditiveRoutes(fact, known.routes, held.routes);
      if (merged) added.routes = merged;
    }
  }
  return Object.keys(added).length ? { ...held, ...added } : null;
}

/** Only what the second reader confirmed, for the value it saw, may leave the Mac. */
// A federation's fixed page is read by rule, not by a model, so a second reader would spend the AI allowance
// checking what cannot have been misread. It would also hold thousands of races behind a daily limit.
const READ_BY_RULE = /^https:\/\/(?:www\.)?(?:rad-net\.de|members\.federciclismo\.it|iprimacup\.cz)\//i;
const DETERMINISTIC_METHODS = new Set(['jsonld', 'rule', 'programme', 'deterministic', 'federciclismo', 'radnet', 'primacup', 'route_links']);
function confirmedDetails(details, entry) {
  const kept = {};
  for (const [field, fact] of Object.entries(details ?? {})) {
    if (field === 'documents' || READ_BY_RULE.test(fact?.sourceUrl ?? '') || DETERMINISTIC_METHODS.has(fact?.method)) { kept[field] = fact; continue; }
    const check = entry?.fields?.[field];
    if (check?.verdict === 'confirmed' && check.value === valueHash(fact?.value)) kept[field] = fact;
  }
  return kept;
}
const valueHash = value => createHash('sha256').update(JSON.stringify(value ?? null)).digest('hex').slice(0, 16);

/** The pure decision, for one race as held in the three places. */
const STAND_IN_HOSTS = /(^|\.)(kalendar\.winspace\.cz|odjazd\.pl|kalendarzrowerowy\.pl|eventivsport\.com|granfondoguide\.com|finishers\.com|bikeboard\.at|radsport-events\.de|rideandrest\.net|cyklokalendar\.cz)$/i;
// Registration portals: the race's own site, even its homepage, is the better main link.
const PORTAL_HOSTS = /(^|\.)(sportchallenge\.cz|sportsoft\.cz|raceresult\.com|winningtime\.it|nazavody\.cz|dostartu\.pl|elektronicznezapisy\.pl|datasport\.com|endu\.net|njuko\.com)$/i;
function pageKind(url) {
  try {
    const { hostname, pathname } = new URL(url);
    if (PORTAL_HOSTS.test(hostname.replace(/^www\./, ''))) return 'portal';
    if (STAND_IN_HOSTS.test(hostname.replace(/^www\./, ''))) return 'calendar';
    return pathname.replace(/\/+$/, '') ? 'page' : 'home';
  } catch { return null; }
}
/** Someone changing the link on the server since the copy keeps it; only stand-ins are replaced, and never by one. */
function betterWebsite(work, base, target) {
  if (!work || !target || work === target || base !== target) return false;
  const was = pageKind(target), now = pageKind(work);
  if (was === 'portal') return now === 'page' || now === 'home';
  return now === 'page' && (was === 'home' || was === 'calendar');
}
function eventFills(work, base, target) {
  if (!work || !target || target.merged_into_id || work.merged_into_id) return null;
  // Not in the copy at all: the Mac itself created this race later, so nothing was there to remove.
  base ??= {};
  // Not the same edition any more, so nothing the Mac read about it applies.
  if (work.start_date !== target.start_date || work.name !== target.name) return null;
  const locks = target.locked_fields ?? [];
  const after = {}, before = {};
  for (const field of EVENT_FIELDS) {
    if (fillable(field, work[field]) && isEmpty(base[field]) && isEmpty(target[field])) { after[field] = work[field]; before[field] = target[field] ?? null; }
  }
  // The one value that may change: a homepage or a calendar's stand-in gives way to the race's own page.
  if (betterWebsite(work.website_url, base.website_url, target.website_url)) { after.website_url = work.website_url; before.website_url = target.website_url; }
  const practical = practicalFill(work, base, target);
  if (practical) { after.practical_details = practical; before.practical_details = target.practical_details ?? {}; }
  const ageLocked = AGE_LOCKS.some(lock => locks.includes(lock));
  const emptyAgeFill = !isEmpty(work.age_categories) && isEmpty(base.age_categories) && isEmpty(target.age_categories);
  const explicitAgeUpgrade = !isEmpty(work.age_categories) && work.age_confidence === 'explicit'
    && !isEmpty(target.age_categories) && target.age_confidence !== 'explicit' && base.age_confidence !== 'explicit';
  // The copy keeps the ages it once read. Where the server has decided on them since (a later
  // reading of the regulations), the older set must not come back over it.
  const decidedSince = Boolean(target.age_read_at) && !(Date.parse(work.age_read_at) > Date.parse(target.age_read_at));
  // Ages taken from the race's own regulations give way only to another reading of regulations.
  const fromRegulations = method => /^regulation_/.test(method ?? '');
  const outranked = fromRegulations(target.age_method) && !fromRegulations(work.age_method);
  if (!ageLocked && !decidedSince && !outranked && (emptyAgeFill || explicitAgeUpgrade)) {
    for (const field of AGE_FIELDS) if (!same(work[field], target[field])) { after[field] = work[field]; before[field] = target[field] ?? null; }
  }
  const workSeen = work.last_seen_at ? Date.parse(work.last_seen_at) : NaN;
  const targetSeen = target.last_seen_at ? Date.parse(target.last_seen_at) : NaN;
  if (Number.isFinite(workSeen) && !locks.includes('last_seen_at')
    && (!target.last_seen_at || !Number.isFinite(targetSeen) || workSeen - targetSeen > 60 * 60_000)) {
    after.last_seen_at = work.last_seen_at;
    before.last_seen_at = target.last_seen_at ?? null;
  }
  return Object.keys(after).length ? { after, before } : null;
}

/** A pin, only where neither the server nor the copy ever had one. */
function locationFill(work, base, target) {
  if (!work || !base || !target || work.lat === null || work.lng === null || base.lat !== null || target.lat !== null || target.geog !== null) return null;
  if (target.geocode_status === 'skipped') return null;
  const after = { lat: work.lat, lng: work.lng, geog: `SRID=4326;POINT(${work.lng} ${work.lat})`, geocode_status: 'ok', geocode_query: work.geocode_query ?? null };
  const before = { lat: null, lng: null, geog: null, geocode_status: target.geocode_status ?? null, geocode_query: target.geocode_query ?? null };
  return { after, before };
}

/** Series links and branding, only where empty in both the copy and on the server. */
function seriesFills(work, base, target) {
  if (!work || !target) return null;
  base ??= {};
  if (work.slug !== target.slug) return null;
  const after = {}, before = {};
  for (const field of SERIES_FIELDS) {
    if (fillable(field, work[field]) && isEmpty(base[field]) && isEmpty(target[field])) { after[field] = work[field]; before[field] = target[field] ?? null; }
  }
  return Object.keys(after).length ? { after, before } : null;
}

const readRows = (queryFn, database, query) => new Map(JSON.parse(queryFn(database, `select coalesce(json_agg(t), '[]') from (${query}) t`)).map(row => [row.id, row]));

function fillPlan(directory, { work = 'letsrace', base = 'letsrace_baseline', target, maxRaces = 40, maxPlaces = 40, maxSeries = 40, maxSeen = 500, gate = null, query = psql }) {
  mkdirSync(directory, { recursive: true });
  const columns = ['id', 'name', 'start_date', 'merged_into_id', 'practical_details', 'last_seen_at', ...EVENT_FIELDS, ...AGE_FIELDS].join(',');
  // Upcoming races only: an old edition's details help nobody enough to refresh its page.
  const eventsFrom = database => readRows(query, database, `select ${columns} from public.events where start_date >= current_date and coalesce(event_type, '') <> 'ride'`);
  const [workEvents, baseEvents, targetEvents] = [eventsFrom(work), eventsFrom(base), eventsFrom(target)];
  const targetLocks = readRows(query, target, `select event_id as id, locked_fields from public.event_overrides`);
  const lastAgeRead = database => readRows(query, database, `select event_id as id, max(created_at) as at, (array_agg(method order by created_at desc))[1] as method from public.event_facts where field in (${AGE_FIELDS.map(f => `'${f}'`).join(',')}) group by event_id`);
  const [workAges, targetAges] = [lastAgeRead(work), lastAgeRead(target)];
  const changes = [];
  let waiting = 0, races = 0, seenRaces = 0;
  const filled = new Map();
  const fields = {};
  const candidates = [];
  for (const [id, row] of workEvents) {
    const held = targetEvents.get(id);
    const checked = { ...row, age_read_at: workAges.get(id)?.at, age_method: workAges.get(id)?.method, ...(gate ? { practical_details: confirmedDetails(row.practical_details, gate[id]) } : {}) };
    const fill = eventFills(checked, baseEvents.get(id), held && { ...held, age_read_at: targetAges.get(id)?.at, age_method: targetAges.get(id)?.method, locked_fields: targetLocks.get(id)?.locked_fields });
    if (!fill) continue;
    const keys = Object.keys(fill.after);
    const seenOnly = keys.length === 1 && keys[0] === 'last_seen_at';
    if (seenOnly) {
      if (seenRaces >= maxSeen) continue;
      seenRaces++;
      for (const field of keys) fields[field] = (fields[field] ?? 0) + 1;
      changes.push({ tab: 'public.events', pk: { id }, owner: id, op: 'update', before: fill.before, after: fill.after });
      continue;
    }
    // A photo or icon should never consume the last slots ahead of a guide or registration.
    const priority = keys.includes('practical_details') || keys.includes('regulations_url') || keys.includes('registration_url') ? 0
      : keys.every(key => MEDIA_FIELDS.includes(key) || key === 'facebook_url' || key === 'last_seen_at') ? 2 : 1;
    candidates.push({ id, keys, fill, priority, day: row.start_date });
  }
  candidates.sort((a,b) => a.priority-b.priority || String(a.day).localeCompare(String(b.day)) || a.id.localeCompare(b.id));
  for (const {id,keys,fill} of candidates) {
    if (races >= maxRaces) { waiting++; continue; }
    races++;
    filled.set(id, keys);
    for (const field of keys) fields[field] = (fields[field] ?? 0) + 1;
    changes.push({ tab: 'public.events', pk: { id }, owner: id, op: 'update', before: fill.before, after: fill.after });
  }
  if (filled.size) {
    const list = [...filled.keys()].map(id => `'${id}'::uuid`).join(',');
    const known = new Set(JSON.parse(query(base, `select coalesce(json_agg(id), '[]') from public.event_facts where event_id in (${list})`)));
    // Evidence travels with the field it proves.
    const facts = JSON.parse(query(work, `select coalesce(json_agg(t), '[]') from public.event_facts t where event_id in (${list}) and status = 'active'`));
    for (const fact of facts) {
      const changedFields = filled.get(fact.event_id);
      const matchesFact = changedFields.includes(fact.field)
        || (fact.field === 'age_categories' && changedFields.includes('age_confidence'))
        || (String(fact.field).startsWith('practical.') && changedFields.includes('practical_details') && (!gate || confirmedDetails(workEvents.get(fact.event_id)?.practical_details, gate[fact.event_id])[String(fact.field).slice(10)]));
      if (!known.has(fact.id) && matchesFact) changes.push({ tab: 'public.event_facts', pk: { id: fact.id }, owner: fact.event_id, op: 'insert', after: fact });
    }
    const hasCategories = new Set(JSON.parse(query(target, `select coalesce(json_agg(distinct event_id), '[]') from public.event_categories where event_id in (${list})`)));
    const categories = JSON.parse(query(work, `select coalesce(json_agg(t), '[]') from public.event_categories t where event_id in (${list})`));
    for (const category of categories) if (filled.get(category.event_id).includes('age_categories') && !hasCategories.has(category.event_id)) changes.push({ tab: 'public.event_categories', pk: { id: category.id }, owner: category.event_id, op: 'insert', after: category });
  }
  // A place is not tied to one race, and nothing about a pin needs a page refreshed at once.
  const placeColumns = 'id,lat,lng,geog is not null as geog,geocode_query,geocode_status';
  const placesFrom = (database, where) => readRows(query, database, `select ${placeColumns} from public.locations where ${where}`);
  const workPlaces = placesFrom(work, 'lat is not null'), basePlaces = placesFrom(base, 'lat is null'), targetPlaces = placesFrom(target, 'lat is null');
  let places = 0;
  for (const [id, row] of workPlaces) {
    const held = targetPlaces.get(id);
    if (!held) continue;
    const fill = locationFill(row, basePlaces.get(id), { ...held, geog: held.geog ? true : null });
    if (!fill) continue;
    if (places >= maxPlaces) { waiting++; continue; }
    places++;
    changes.push({ tab: 'public.locations', pk: { id }, op: 'update', before: fill.before, after: fill.after });
  }
  const seriesColumns = ['id', 'slug', ...SERIES_FIELDS].join(',');
  const seriesFrom = database => readRows(query, database, `select ${seriesColumns} from public.series`);
  const [workSeries, baseSeries, targetSeries] = [seriesFrom(work), seriesFrom(base), seriesFrom(target)];
  let series = 0;
  for (const [id, row] of workSeries) {
    const fill = seriesFills(row, baseSeries.get(id), targetSeries.get(id));
    if (!fill) continue;
    if (series >= maxSeries) { waiting++; continue; }
    series++;
    changes.push({ tab: 'public.series', pk: { id }, op: 'update', before: fill.before, after: fill.after });
  }
  const file = join(directory, 'changes.ndjson'), body = changes.map(change => JSON.stringify(change)).join('\n');
  writeFileSync(file, body);
  const sha256 = createHash('sha256').update(body).digest('hex');
  // This module is the review for this kind of change: nothing else can reach the file.
  writeFileSync(join(directory, 'plan.json'), JSON.stringify({ at: new Date().toISOString(), reviewedAt: new Date().toISOString(), kind: 'fill-empty', rows: changes.length, races, seenRaces, places, series, waiting, sha256, fields }, null, 2));
  return { file, sha256, rows: changes.length, races, seenRaces, places, series, waiting };
}

module.exports = {betterWebsite, confirmedDetails, valueHash, fillPlan, eventFills, practicalFill, locationFill, seriesFills, EVENT_FIELDS, SERIES_FIELDS, AGE_FIELDS };
