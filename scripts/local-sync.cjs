/**
 * Send the results of a local pass to another database as a checked three-way merge.
 *
 *   node scripts/local-sync.cjs plan --out=DIR
 *       Compare the working copy with its untouched twin and write the change set.
 *       Moved dates, renames and status changes go to a separate file for review.
 *   node scripts/local-sync.cjs apply --changes=FILE --target=DB [--dry-run] [--batch=500]
 *       Merge it into a local database and write a journal for rollback.
 *   node scripts/local-sync.cjs rollback --journal=FILE --target=DB
 *       Undo an earlier apply, row by row, only where nobody changed the row since.
 *
 *   node scripts/local-sync.cjs send --changes=FILE --confirm=SHA256 [--dry-run]
 *       Send an approved plan to the real server. Reads its own server connection, refuses
 *       to run inside a local pass, and needs the plan's exact fingerprint as confirmation.
 *
 * Otherwise the target must be a database on this computer.
 */
const { execFileSync } = require('node:child_process');
const { mkdirSync, readFileSync, writeFileSync, rmSync } = require('node:fs');
const { createHash, randomUUID } = require('node:crypto');
const { dirname, join, resolve } = require('node:path');

const BIN = process.env.LOCAL_PG_BIN ?? '/opt/homebrew/opt/postgresql@17/bin';
const ENV = { ...process.env, LC_ALL: 'en_US.UTF-8', PGTZ: 'UTC' };
const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);

/**
 * Results only. Reading state (hashes, poll times, read receipts) stays on the Mac: it must
 * not tell the target that work is done when some of that work was held back. Candidates hold
 * publishing tokens and merge history must be created by the target, so neither travels here.
 */
const TABLES = ['locations', 'series', 'events', 'event_sources', 'event_series', 'event_categories', 'event_facts'];
/** Worked out by the target's own triggers, so a pass must not dictate them. */
const DERIVED = ['public_revision', 'search_text'];
const SERVER = Symbol('server');

/**
 * Changes that decide what a rider sees, and that a wrong identity match can produce.
 * They wait for review instead of going out with the rest, along with everything else
 * the pass wrote to that race, because all of it may belong to a different race.
 */
const REVIEW_COLUMNS = ['start_date', 'end_date', 'name', 'status', 'merged_into_id'];

/**
 * Which decisive changes may go out without a person, because the plan itself carries the proof.
 * A date counts when a fact written with it quotes the source page and names the page, and the
 * fact's value is the new date. A cancellation counts the same way. A rename, a merge and any
 * other status change never do: those wait for a person. Evidence is looked for in the same plan,
 * so a change that arrives without its fact is held, as before.
 */
const DATE_COLUMNS = ['start_date', 'end_date'];
const CANCELLED_WORDING = /cancel|zru[sš]en|odvol[aá]n|abgesagt|entf[aä]llt|annull|odwo[lł]an|storn|annul[eé]/i;
function proofFor(change, facts) {
  const proof = (field, value, wording) => facts.find(fact => fact.field === field && String(fact.value) === String(value)
    && typeof fact.quote === 'string' && fact.quote.trim() && typeof fact.source_url === 'string' && fact.source_url.trim()
    && fact.method !== 'calendar_elapsed' && (!wording || wording.test(fact.quote))) ?? null;
  return column => {
    if (DATE_COLUMNS.includes(column)) return change.after[column] != null ? proof(column, change.after[column]) : null;
    // A race's quote may name only its date; a cancellation needs words that say the race is off.
    if (column === 'status') return change.after.status === 'cancelled' ? proof('status', 'cancelled', CANCELLED_WORDING) : null;
    return null;
  };
}
const provenChange = (change, facts) => { const find = proofFor(change, facts); return column => Boolean(find(column)); };

function separateForReview(changes) {
  const isEvent = change => change.tab === 'public.events' && change.op === 'update';
  const reasons = new Map();
  const factsOf = new Map();
  for (const change of changes) {
    if (change.tab !== 'public.event_facts' || change.op !== 'insert' || !change.after) continue;
    const list = factsOf.get(change.owner ?? change.after.event_id) ?? [];
    list.push(change.after);
    factsOf.set(change.owner ?? change.after.event_id, list);
  }
  for (const change of changes) {
    if (!isEvent(change)) continue;
    const proven = provenChange(change, factsOf.get(change.pk.id) ?? []);
    const decisive = REVIEW_COLUMNS.filter(column => column in change.after && !proven(column));
    if (decisive.length) reasons.set(change.pk.id, decisive);
  }
  const eventOf = change => change.owner ?? (change.tab === 'public.events' ? change.pk.id : (change.after ?? change.before)?.event_id);
  const send = [], held = [];
  for (const change of changes) {
    const reason = reasons.get(eventOf(change));
    if (reason) held.push({ ...change, heldBecause: reason });
    else send.push(change);
  }
  return { send, held };
}

/** The server connection exists only for the send step, never for a pass or a rehearsal. */
function serverEnvironment() {
  if (process.env.LETSRACE_LOCAL_PASS === '1') throw Error('Sending is not allowed from inside a local pass');
  const line = readFileSync('.env.local', 'utf8').split('\n').map(text => text.trim()).findLast(text => text.startsWith('SUPABASE_DB_URL='));
  if (!line) throw Error('SUPABASE_DB_URL is missing from .env.local');
  const url = new URL(line.slice('SUPABASE_DB_URL='.length).replace(/^["']|["']$/g, ''));
  return { ...ENV, PGHOST: url.hostname, PGPORT: url.port || '5432', PGUSER: decodeURIComponent(url.username), PGPASSWORD: decodeURIComponent(url.password), PGDATABASE: url.pathname.slice(1) || 'postgres', PGSSLMODE: 'require', PGAPPNAME: 'letsrace-local-send' };
}

const psql = (database, sql) => execFileSync(`${BIN}/psql`, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1', '-c', sql],
  { encoding: 'utf8', maxBuffer: 2 ** 31 - 1, env: ENV });
const runFile = (database, file) => database === SERVER
  ? execFileSync(`${BIN}/psql`, ['-qAt', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', maxBuffer: 2 ** 31 - 1, env: serverEnvironment() })
  : execFileSync(`${BIN}/psql`, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', maxBuffer: 2 ** 31 - 1, env: ENV });

/**
 * Build a map from local series UUID -> existing target series UUID whenever a
 * local series insert carries a slug that already exists on target under another ID.
 */
function findSeriesSlugCollisions(localRows, targetRows) {
  const targetBySlug = new Map();
  for (const row of targetRows) {
    if (typeof row?.slug === 'string' && row.slug && typeof row?.id === 'string' && row.id) {
      targetBySlug.set(row.slug, row.id);
    }
  }
  const remap = new Map();
  const targetIds = new Set();
  for (const row of localRows) {
    if (typeof row?.slug !== 'string' || !row.slug || typeof row?.id !== 'string' || !row.id) continue;
    const targetId = targetBySlug.get(row.slug);
    if (targetId && targetId !== row.id) {
      remap.set(row.id, targetId);
      targetIds.add(targetId);
    }
  }
  return { remap, targetIds };
}

function remapSeriesField(obj, remap) {
  if (!obj || typeof obj.series_id !== 'string') return obj;
  const next = remap.get(obj.series_id);
  return next ? { ...obj, series_id: next } : obj;
}

function remapAfterRows(table, after, key, remap) {
  if (!remap.size) return after;
  if (table === 'event_series') {
    const remapped = {};
    for (const row of Object.values(after)) {
      const nextRow = remapSeriesField(row, remap);
      const nextKey = key.map(column => String(nextRow[column])).join('\x1f');
      if (!(nextKey in remapped) || (nextRow.is_primary && !remapped[nextKey].is_primary)) {
        remapped[nextKey] = nextRow;
      }
    }
    return remapped;
  }
  if (table === 'event_facts') {
    const remapped = {};
    for (const [rowId, row] of Object.entries(after)) {
      remapped[rowId] = row?.field === 'series_id' && typeof row.value === 'string' && remap.has(row.value)
        ? { ...row, value: remap.get(row.value) }
        : row;
    }
    return remapped;
  }
  const remapped = {};
  for (const [rowId, row] of Object.entries(after)) {
    remapped[rowId] = remapSeriesField(row, remap);
  }
  return remapped;
}

/**
 * Drop planned public.series inserts whose slug already exists in target under a different
 * UUID (plus any matching target series delete), and remap series_id references across all
 * dependent changes (events, event_series, event_facts, or any table with series_id).
 */
function resolveSeriesSlugCollisions(changes, targetSeries) {
  const localSeriesInserts = changes
    .filter(change => change.tab === 'public.series' && change.op === 'insert')
    .map(change => ({ id: change.pk?.id ?? change.after?.id, slug: change.after?.slug }));
  const { remap, targetIds } = findSeriesSlugCollisions(localSeriesInserts, targetSeries);
  if (!remap.size) return { changes, remappedSeries: remap, droppedSeriesInserts: 0 };

  let droppedSeriesInserts = 0;
  const resolved = [];
  const seenEventSeriesInserts = new Map();
  for (const change of changes) {
    if (change.tab === 'public.series') {
      const id = change.pk?.id ?? (change.op === 'delete' ? change.before?.id : change.after?.id);
      if (change.op === 'insert' && id && remap.has(id)) { droppedSeriesInserts++; continue; }
      if (change.op === 'delete' && id && targetIds.has(id)) continue;
      resolved.push(change);
      continue;
    }
    const pk = remapSeriesField(change.pk, remap);
    let after = remapSeriesField(change.after, remap);
    let before = remapSeriesField(change.before, remap);
    if (change.tab === 'public.event_facts') {
      if (after?.field === 'series_id' && typeof after.value === 'string' && remap.has(after.value)) {
        after = { ...after, value: remap.get(after.value) };
      }
      if (before?.field === 'series_id' && typeof before.value === 'string' && remap.has(before.value)) {
        before = { ...before, value: remap.get(before.value) };
      }
    }
    if (change.op === 'update' && after && before && 'series_id' in after && 'series_id' in before && after.series_id === before.series_id) {
      const nextAfter = { ...after };
      const nextBefore = { ...before };
      delete nextAfter.series_id;
      delete nextBefore.series_id;
      if (!Object.keys(nextAfter).length) continue;
      after = nextAfter;
      before = nextBefore;
    }
    const nextChange = pk !== change.pk || after !== change.after || before !== change.before
      ? { ...change, pk, ...(after !== undefined ? { after } : {}), ...(before !== undefined ? { before } : {}) }
      : change;
    if (nextChange.tab === 'public.event_series' && nextChange.op === 'insert' && pk?.event_id && pk?.series_id) {
      const esKey = `${pk.event_id}\x1f${pk.series_id}`;
      const existingIndex = seenEventSeriesInserts.get(esKey);
      if (existingIndex !== undefined) {
        if (nextChange.after?.is_primary && !resolved[existingIndex].after?.is_primary) {
          resolved[existingIndex] = nextChange;
        }
        continue;
      }
      seenEventSeriesInserts.set(esKey, resolved.length);
    }
    resolved.push(nextChange);
  }
  return { changes: resolved, remappedSeries: remap, droppedSeriesInserts };
}

function plan(outDirectory, work = 'letsrace', base = 'letsrace_baseline', { onlyFactsOfNewRaces = false, query = psql } = {}) {
  mkdirSync(outDirectory, { recursive: true });
  const changes = [], summary = {};
  let seriesIdRemap = new Map(), collidingTargetSeriesIds = new Set();
  for (const table of TABLES) {
    const name = `public.${table}`;
    // A target copied without its evidence table: only new races' evidence can be planned.
    const newRaces = table === 'event_facts' && onlyFactsOfNewRaces ? changes.filter(c => c.tab === 'public.events' && c.op === 'insert').map(c => `'${c.pk.id}'::uuid`) : null;
    if (newRaces && !newRaces.length) continue;
    const { key, generated } = JSON.parse(query(work, `select json_build_object(
      'key', (select json_agg(a.attname order by k.ord) from pg_index i cross join lateral unnest(i.indkey) with ordinality k(attnum, ord)
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum where i.indrelid = '${name}'::regclass and i.indisprimary),
      'generated', coalesce((select json_agg(attname) from pg_attribute where attrelid = '${name}'::regclass and attgenerated <> ''), '[]'))`));
    const skip = new Set([...DERIVED, ...generated]);
    const id = key.map(column => `t."${column}"::text`).join(` || chr(31) || `);
    const read = database => JSON.parse(query(database, `select coalesce(json_object_agg(${id}, to_jsonb(t)), '{}') from ${name} t${newRaces ? ` where t.event_id in (${newRaces.join(',')})` : ''}`));
    const before = read(base);
    let after = read(work);
    if (table === 'series') {
      const localInserts = Object.entries(after).filter(([rowId]) => !(rowId in before)).map(([, row]) => row);
      ({ remap: seriesIdRemap, targetIds: collidingTargetSeriesIds } = findSeriesSlugCollisions(localInserts, Object.values(before)));
    } else if (seriesIdRemap.size) {
      after = remapAfterRows(table, after, key, seriesIdRemap);
    }
    const count = { insert: 0, update: 0, delete: 0, columns: {} };
    const pkOf = row => Object.fromEntries(key.map(column => [column, row[column]]));
    // Which race a row belongs to, kept even when its link did not change.
    const ownerOf = row => table === 'events' ? row.id : row.event_id ?? undefined;
    const trimmed = row => Object.fromEntries(Object.entries(row).filter(([column]) => !generated.includes(column)));
    for (const [rowId, row] of Object.entries(after)) {
      const old = before[rowId];
      if (!old) {
        if (table === 'series' && seriesIdRemap.has(row.id)) continue;
        changes.push({ tab: name, pk: pkOf(row), owner: ownerOf(row), op: 'insert', after: trimmed(row) }); count.insert++; continue;
      }
      const changed = Object.keys(row).filter(column => !skip.has(column) && JSON.stringify(row[column]) !== JSON.stringify(old[column]));
      if (!changed.length) continue;
      changes.push({ tab: name, pk: pkOf(row), owner: ownerOf(row), op: 'update', before: Object.fromEntries(changed.map(c => [c, old[c]])), after: Object.fromEntries(changed.map(c => [c, row[c]])) });
      count.update++;
      for (const column of changed) count.columns[column] = (count.columns[column] ?? 0) + 1;
    }
    for (const [rowId, row] of Object.entries(before)) if (!(rowId in after)) {
      if (table === 'series' && collidingTargetSeriesIds.has(row.id)) continue;
      changes.push({ tab: name, pk: pkOf(row), owner: ownerOf(row), op: 'delete', before: trimmed(row) }); count.delete++;
    }
    if (count.insert || count.update || count.delete) summary[table] = count;
  }
  const { send, held } = separateForReview(changes);
  const body = send.map(change => JSON.stringify(change)).join('\n');
  const file = join(outDirectory, 'changes.ndjson'), heldFile = join(outDirectory, 'held-for-review.ndjson');
  writeFileSync(file, body);
  writeFileSync(heldFile, held.map(change => JSON.stringify(change)).join('\n'));
  const heldRaces = new Set(held.filter(change => change.tab === 'public.events').map(change => change.pk.id)).size;
  writeFileSync(join(outDirectory, 'plan.json'), JSON.stringify({ at: new Date().toISOString(), rows: send.length, heldRows: held.length, heldRaces, sha256: createHash('sha256').update(body).digest('hex'), summary }, null, 2));
  return { file, heldFile, rows: send.length, heldRows: held.length, heldRaces, summary };
}

const CSV = `with (format csv, delimiter E'\\x02', quote E'\\x01')`;
const quote = path => `'${path.replaceAll("'", "''")}'`;

/**
 * Group changes into transaction batches while keeping every race package intact and
 * keeping any newly inserted parent row (locations, series, watched_urls) in the same
 * batch as every race that references it. Otherwise a parent applied in batch 1 would be
 * rolled back in --dry-run (or isolated) before batch 2's race inserts ran.
 */
function buildBatches(lines, batchSize) {
  const parsed = lines.map(line => JSON.parse(line));
  const newParents = new Map();
  for (const change of parsed) {
    if (change.op !== 'insert') continue;
    if (change.tab === 'public.locations' || change.tab === 'public.series' || change.tab === 'public.watched_urls') {
      newParents.set(`${change.tab}:${change.pk?.id}`, `${change.tab}:${JSON.stringify(change.pk)}`);
    }
  }
  const parentOf = new Map();
  const findGroup = key => {
    while (parentOf.has(key) && parentOf.get(key) !== key) {
      const next = parentOf.get(key);
      if (parentOf.has(next)) parentOf.set(key, parentOf.get(next));
      key = next;
    }
    return key;
  };
  const unionGroups = (a, b) => {
    const ra = findGroup(a), rb = findGroup(b);
    if (ra !== rb) parentOf.set(rb, ra);
  };
  const raceKeyOf = change => change.owner ?? (change.tab === 'public.events' ? change.pk?.id : change.after?.event_id ?? change.before?.event_id) ?? `${change.tab}:${JSON.stringify(change.pk)}`;
  for (const change of parsed) {
    if (change.op !== 'insert' && change.op !== 'update') continue;
    const raceKey = raceKeyOf(change);
    if (change.tab === 'public.events') {
      const placeKey = newParents.get(`public.locations:${change.after?.location_id}`);
      if (placeKey) unionGroups(placeKey, raceKey);
      const seriesKey = newParents.get(`public.series:${change.after?.series_id}`);
      if (seriesKey) unionGroups(seriesKey, raceKey);
    } else if (change.tab === 'public.event_series') {
      const seriesKey = newParents.get(`public.series:${change.after?.series_id ?? change.pk?.series_id}`);
      if (seriesKey) unionGroups(seriesKey, raceKey);
    } else if (change.tab === 'public.event_sources') {
      const sourceKey = newParents.get(`public.watched_urls:${change.after?.watched_url_id}`);
      if (sourceKey) unionGroups(sourceKey, raceKey);
    }
  }
  const groups = new Map();
  for (const [index, line] of lines.entries()) {
    const change = parsed[index];
    const rawKey = (change.op === 'insert' && newParents.get(`${change.tab}:${change.pk?.id}`)) || raceKeyOf(change);
    const key = findGroup(rawKey);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(line);
  }
  const batches = [[]];
  for (const rows of groups.values()) {
    if (batches.at(-1).length && batches.at(-1).length + rows.length > batchSize) batches.push([]);
    batches.at(-1).push(...rows);
  }
  return batches;
}

function apply({ file, target, dryRun = false, batch = 500, exact = false, journalOut, planSha, crashAfterBatch }) {
  if (target !== SERVER && (!/^letsrace_[a-z0-9_]+$/.test(target ?? '') || target === 'letsrace_baseline')) throw Error('The target must be a named local test database');
  const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
  const work = join(dirname(resolve(file)), `.apply-${randomUUID()}`);
  mkdirSync(work, { recursive: true });
  const totals = { applied: 0, unchanged: 0, conflict: 0, group_held: 0, failed: 0, pending: 0, skippedLockedColumns: 0 };
  const byTable = {}, problems = [], journal = [];
  const started = Date.now();
  const sha = planSha ?? createHash('sha256').update(lines.join('\n')).digest('hex');
  let transactions = 0, remaining = lines, batchNumber = 0;
  // Why a row still waits after its last round: the database's own words, for the report.
  const waitingWhy = new Map();
  try {
    // A child held back by a later batch gets another round; a real problem stays reported.
    for (let round = 0; round < 3 && remaining.length; round++) {
      const held = [];
      const batches = buildBatches(remaining, batch);
      for (const part of batches) {
        if (!part.length) continue;
        batchNumber++;
        const input = join(work, 'in.ndjson'), output = join(work, 'out.ndjson'), journalFile = join(work, 'journal.ndjson'), script = join(work, 'run.sql');
        writeFileSync(input, part.join('\n') + '\n');
        writeFileSync(script, `begin;
set local statement_timeout = '5min';
set local lock_timeout = '30s';
create temp table _settings on commit drop as select ${exact} as exact, array['public_revision','search_text']::text[] as excluded;
create temp table _raw (line jsonb) on commit drop;
\\copy _raw(line) from ${quote(input)} ${CSV}
create temp table _cs on commit drop as select row_number() over () as seq, line ->> 'tab' as tab, line -> 'pk' as pk, line ->> 'op' as op, line ->> 'owner' as owner,
  coalesce(line ->> 'owner', (line ->> 'tab') || (line ->> 'pk')) as grp,
  line -> 'before' as before, line -> 'after' as after, 'pending'::text as state, null::text as reason, null::text[] as columns, null::text[] as skipped_locked, line as raw from _raw;
create temp table _journal (seq bigint, tab text, pk jsonb, op text, before jsonb, after jsonb, owner text) on commit drop;
\\i ${quote(resolve(__dirname, 'local-sync.sql'))}
\\copy (select json_build_object('tab', tab, 'op', op, 'pk', pk, 'state', state, 'reason', reason, 'columns', columns, 'locked', skipped_locked, 'raw', case when state = 'pending' then raw end) from _cs order by seq) to ${quote(output)} ${CSV}
\\copy (select json_build_object('tab', tab, 'op', op, 'pk', pk, 'owner', owner, 'before', before, 'after', after) from _journal order by seq) to ${quote(journalFile)} ${CSV}
${dryRun || exact ? '' : `insert into public.pipeline_sync_batches (plan_sha, batch, summary, journal)
  select '${sha}', ${batchNumber}, (select jsonb_object_agg(state, n) from (select state, count(*) n from _cs group by 1) x),
    coalesce((select jsonb_agg(jsonb_build_object('tab', tab, 'op', op, 'pk', pk, 'owner', owner, 'before', before, 'after', after) order by seq) from _journal), '[]');`}
${dryRun ? 'rollback' : 'commit'};
`);
        runFile(target, script);
        transactions++;
        if (crashAfterBatch === batchNumber) throw Error('rehearsed crash after commit');
        for (const row of readFileSync(output, 'utf8').split('\n').filter(Boolean).map(JSON.parse)) {
          if (row.state === 'pending') { held.push(JSON.stringify(row.raw)); waitingWhy.set(JSON.stringify(row.raw), { tab: row.tab, pk: row.pk, op: row.op, state: 'pending', reason: row.reason }); continue; }
          totals[row.state]++;
          const entry = byTable[row.tab] ??= { applied: 0, unchanged: 0, conflict: 0, failed: 0 };
          entry[row.state]++;
          if (row.locked?.length) totals.skippedLockedColumns += row.locked.length;
          if (row.state === 'conflict' || row.state === 'failed' || row.locked?.length) problems.push({ tab: row.tab, pk: row.pk, op: row.op, state: row.state, reason: row.reason, columns: row.columns, locked: row.locked });
        }
        journal.push(...readFileSync(journalFile, 'utf8').split('\n').filter(Boolean));
      }
      remaining = held;
    }
    totals.pending = remaining.length;
    // A key still taken after every round is a real duplicate: its row failed, the rest of its race was held.
    const duplicateGroups = new Set(remaining.filter(line => waitingWhy.get(line)?.reason?.startsWith('unique:')).map(line => { const change = JSON.parse(line); return change.owner ?? `${change.tab}${JSON.stringify(change.pk)}`; }));
    for (const line of remaining) {
      const why = waitingWhy.get(line), change = JSON.parse(line), group = change.owner ?? `${change.tab}${JSON.stringify(change.pk)}`;
      if (!duplicateGroups.has(group)) { if (why) problems.push(why); continue; }
      const state = why?.reason?.startsWith('unique:') ? 'failed' : 'group_held';
      totals.pending--; totals[state]++;
      const entry = byTable[change.tab] ??= { applied: 0, unchanged: 0, conflict: 0, failed: 0 };
      if (state === 'failed') { entry.failed++; problems.push({ ...why, state, reason: why.reason.slice(7) }); }
      else entry.group_held = (entry.group_held ?? 0) + 1;
    }
  } finally { rmSync(work, { recursive: true, force: true }); }
  // A convenience copy: the target's pipeline_sync_batches is the record that counts.
  if (journalOut) writeFileSync(journalOut, journal.slice().reverse().join('\n'));
  return { dryRun, seconds: Math.round((Date.now() - started) / 100) / 10, transactions, totals, byTable, problems };
}

if (require.main === module) {
  const step = process.argv[2];
  if (step === 'plan') {
    const { rows, heldRows, heldRaces, summary } = plan(arg('out') ?? 'tmp/local-sync');
    console.log(JSON.stringify({ rows, heldRows, heldRaces, summary }, null, 1));
  } else if (step === 'send') {
    const file = arg('changes'), sha = assertReviewed(file);
    if (arg('confirm') !== sha) throw Error(`Confirm with --confirm=${sha}`);
    const { problems, ...shown } = apply({ file, planSha: sha, target: SERVER, dryRun: process.argv.includes('--dry-run'), batch: Number(arg('batch') ?? 200), journalOut: process.argv.includes('--dry-run') ? undefined : `${file}.journal` });
    if (arg('problems')) writeFileSync(arg('problems'), JSON.stringify(problems, null, 2));
    console.log(JSON.stringify({ ...shown, problemSample: problems.slice(0, 5) }, null, 1));
  } else if (step === 'apply' || step === 'rollback') {
    const file = arg(step === 'apply' ? 'changes' : 'journal');
    const planSha = step === 'apply' ? assertReviewed(file) : undefined;
    const result = apply({ file, planSha, target: arg('target'), dryRun: process.argv.includes('--dry-run'), batch: Number(arg('batch') ?? 500), exact: step === 'rollback', journalOut: step === 'apply' && !process.argv.includes('--dry-run') ? `${file}.journal` : undefined });
    const { problems, ...shown } = result;
    if (arg('problems')) writeFileSync(arg('problems'), JSON.stringify(problems, null, 2));
    console.log(JSON.stringify({ ...shown, problemSample: problems.slice(0, 5) }, null, 1));
  } else {
    console.error('Usage: local-sync.cjs plan|apply|rollback|send');
    process.exitCode = 1;
  }
}

/** Rebuild the undo list from what the target itself recorded, even after a crash. */
function journalFromTarget(target, planSha, out) {
  const rows = JSON.parse(psql(target, `select coalesce(json_agg(b.journal order by b.id desc), '[]') from public.pipeline_sync_batches b where b.plan_sha = '${planSha}'`));
  writeFileSync(out, rows.flatMap(entries => entries.slice().reverse()).map(entry => JSON.stringify(entry)).join('\n'));
  return rows.length;
}

/** Only an approved plan can be sent: reviewed, and unchanged since the review. */
function assertReviewed(file) {
  const plan = JSON.parse(readFileSync(join(dirname(resolve(file)), 'plan.json'), 'utf8'));
  const sha = createHash('sha256').update(readFileSync(file, 'utf8')).digest('hex');
  if (!plan.reviewedAt) throw Error('This plan has not been through scripts/local-review-new.ts');
  if (plan.sha256 !== sha) throw Error('The change set no longer matches its reviewed plan');
  return sha;
}

module.exports = { plan, apply, buildBatches, assertReviewed, journalFromTarget, separateForReview, provenChange, proofFor, resolveSeriesSlugCollisions, findSeriesSlugCollisions, TABLES, psql };
