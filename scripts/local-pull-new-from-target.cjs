/**
 * Pull new races (and their parents/children) created directly on prod into the
 * local working and baseline databases, and propagate prod merges/hides so local
 * enrichment never duplicates or wastes work on races settled on the server.
 *
 *   const { pullNewFromTarget } = require('./local-pull-new-from-target.cjs');
 *   pullNewFromTarget(remoteDb, { work: 'letsrace', base: 'letsrace_baseline' });
 */
const { execFileSync } = require('node:child_process');
const { reconcileLocalDuplicates } = require('./reconcile-local-split-brain.cjs');

const BIN = process.env.LOCAL_PG_BIN ?? '/opt/homebrew/opt/postgresql@17/bin';
const ENV = { ...process.env, LC_ALL: 'en_US.UTF-8', PGTZ: 'UTC' };
const defaultPsql = (database, sql) =>
  execFileSync(`${BIN}/psql`, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: `${sql}\n`,
    encoding: 'utf8',
    maxBuffer: 2 ** 31 - 1,
    env: ENV,
  });

/** Tables in foreign-key dependency order. */
const TABLES = ['locations', 'series', 'events', 'event_sources', 'event_series', 'event_categories'];

const KEY_BATCH_SIZE = 200;
const INSERT_BATCH_MAX_ROWS = 200;
const INSERT_BATCH_MAX_BYTES = 150_000;

const escapeSql = value => String(value).replaceAll("'", "''");

function keyQuery(table) {
  if (table === 'event_series') {
    return "select coalesce(json_agg(json_build_array(event_id, series_id)), '[]') from public.event_series";
  }
  return `select coalesce(json_agg(id), '[]') from public.${table}`;
}

function serializeKey(table, key) {
  return table === 'event_series' ? `${key[0]}\x1f${key[1]}` : String(key);
}

function rowKey(table, row) {
  return table === 'event_series' ? `${row.event_id}\x1f${row.series_id}` : String(row.id);
}

function chunkItems(items, maxCount = KEY_BATCH_SIZE) {
  const chunks = [];
  for (let i = 0; i < items.length; i += maxCount) {
    chunks.push(items.slice(i, i + maxCount));
  }
  return chunks;
}

function chunkJsonRows(rows) {
  const batches = [];
  let current = [];
  let currentBytes = 2;
  for (const row of rows) {
    const serialized = JSON.stringify(row);
    const nextBytes = currentBytes + serialized.length + (current.length ? 1 : 0);
    if (current.length && (current.length >= INSERT_BATCH_MAX_ROWS || nextBytes > INSERT_BATCH_MAX_BYTES)) {
      batches.push(current);
      current = [];
      currentBytes = 2;
    }
    current.push(row);
    currentBytes += serialized.length + (current.length > 1 ? 1 : 0);
  }
  if (current.length) batches.push(current);
  return batches;
}

function fetchRows(psql, db, table, keys) {
  const rows = [];
  for (const chunk of chunkItems(keys)) {
    const sql = table === 'event_series'
      ? `select coalesce(json_agg(t), '[]') from public.event_series t join (select (x->>0)::uuid as event_id, (x->>1)::uuid as series_id from json_array_elements('${escapeSql(JSON.stringify(chunk))}'::json) x) k using (event_id, series_id)`
      : `select coalesce(json_agg(t), '[]') from public.${table} t where t.id = any(array[${chunk.map(id => `'${escapeSql(id)}'::uuid`).join(',')}])`;
    const batch = JSON.parse(psql(db, sql));
    rows.push(...batch);
  }
  return rows;
}

function insertRows(psql, db, table, rows) {
  if (!rows.length) return 0;
  const cols = psql(
    db,
    `select string_agg(quote_ident(attname), ',' order by attnum) from pg_attribute where attrelid = 'public.${table}'::regclass and attnum > 0 and not attisdropped and attgenerated = ''`,
  ).trim();
  if (!cols) throw Error(`No insertable columns found for public.${table} in ${db}`);

  let total = 0;
  for (const batch of chunkJsonRows(rows)) {
    const payload = escapeSql(JSON.stringify(batch));
    const sql = [
      'begin;',
      'set local session_replication_role = replica;',
      `with ins as (insert into public.${table} (${cols}) select ${cols} from json_populate_recordset(null::public.${table}, '${payload}'::json) on conflict do nothing returning 1)`,
      'select count(*) from ins;',
      'commit;',
    ].join('\n');
    total += Number(psql(db, sql).trim()) || 0;
  }
  return total;
}

function propagateMerged(psql, db, pairs) {
  let total = 0;
  for (const batch of chunkJsonRows(pairs)) {
    const payload = escapeSql(JSON.stringify(batch));
    const sql = [
      'begin;',
      'set local session_replication_role = replica;',
      `with v as (select (x->>'id')::uuid as id, (x->>'merged_into_id')::uuid as merged_into_id from json_array_elements('${payload}'::json) x),`,
      'upd as (update public.events e set merged_into_id = v.merged_into_id from v where e.id = v.id and e.merged_into_id is null and exists (select 1 from public.events target where target.id = v.merged_into_id) returning e.id)',
      'select count(*) from upd;',
      'commit;',
    ].join('\n');
    total += Number(psql(db, sql).trim()) || 0;
  }
  return total;
}

function propagateHidden(psql, db, ids) {
  let total = 0;
  for (const batch of chunkJsonRows(ids)) {
    const payload = escapeSql(JSON.stringify(batch));
    const sql = [
      'begin;',
      'set local session_replication_role = replica;',
      `with upd as (update public.events e set visibility = 'hidden' where e.id in (select (x#>>'{}')::uuid from json_array_elements('${payload}'::json) x) and e.visibility <> 'hidden' returning e.id)`,
      'select count(*) from upd;',
      'commit;',
    ].join('\n');
    total += Number(psql(db, sql).trim()) || 0;
  }
  return total;
}

/**
 * Reconcile local-only split-brain duplicates, copy missing rows for TABLES in
 * dependency order from remoteDb into work and base, and propagate merged_into_id
 * and visibility = 'hidden' to existing events.
 */
function pullNewFromTarget(remoteDb, { work = 'letsrace', base = 'letsrace_baseline', psql = defaultPsql } = {}) {
  if (!remoteDb) throw Error('remoteDb is required');

  const reconciled = reconcileLocalDuplicates(remoteDb, { work, base, psql });

  const inserted = {};
  let workExistingEventIds = new Set();

  for (const table of TABLES) {
    const remoteKeys = JSON.parse(psql(remoteDb, keyQuery(table)));
    const workKeys = new Set(JSON.parse(psql(work, keyQuery(table))).map(k => serializeKey(table, k)));
    const baseKeys = new Set(JSON.parse(psql(base, keyQuery(table))).map(k => serializeKey(table, k)));

    if (table === 'events') {
      workExistingEventIds = workKeys;
    }

    const missingInWork = new Set();
    const missingInBase = new Set();
    const unionKeys = [];
    const seenUnion = new Set();

    for (const key of remoteKeys) {
      const serialized = serializeKey(table, key);
      const needWork = !workKeys.has(serialized);
      const needBase = !baseKeys.has(serialized);
      if (needWork) missingInWork.add(serialized);
      if (needBase) missingInBase.add(serialized);
      if ((needWork || needBase) && !seenUnion.has(serialized)) {
        seenUnion.add(serialized);
        unionKeys.push(key);
      }
    }

    if (!unionKeys.length) {
      inserted[table] = 0;
      continue;
    }

    const rows = fetchRows(psql, remoteDb, table, unionKeys);
    const rowsForWork = rows.filter(row => missingInWork.has(rowKey(table, row)));
    const rowsForBase = rows.filter(row => missingInBase.has(rowKey(table, row)));

    inserted[table] = insertRows(psql, work, table, rowsForWork);
    insertRows(psql, base, table, rowsForBase);
  }

  const remoteMerged = JSON.parse(
    psql(remoteDb, "select coalesce(json_agg(json_build_object('id', id, 'merged_into_id', merged_into_id)), '[]') from public.events where merged_into_id is not null"),
  );
  const remoteHidden = JSON.parse(
    psql(remoteDb, "select coalesce(json_agg(id), '[]') from public.events where visibility = 'hidden'"),
  );

  const workMergedIds = new Set(
    JSON.parse(psql(work, "select coalesce(json_agg(id), '[]') from public.events where merged_into_id is not null")),
  );
  const workHiddenIds = new Set(
    JSON.parse(psql(work, "select coalesce(json_agg(id), '[]') from public.events where visibility = 'hidden'")),
  );

  const toMerge = remoteMerged.filter(row => workExistingEventIds.has(row.id) && !workMergedIds.has(row.id));
  const toHide = remoteHidden.filter(id => workExistingEventIds.has(id) && !workHiddenIds.has(id));

  const merged = toMerge.length ? propagateMerged(psql, work, toMerge) : 0;
  if (toMerge.length) propagateMerged(psql, base, toMerge);

  const hidden = toHide.length ? propagateHidden(psql, work, toHide) : 0;
  if (toHide.length) propagateHidden(psql, base, toHide);

  return {
    inserted,
    propagated: { merged, hidden },
    reconciled,
  };
}

if (require.main === module) {
  const remoteDb = process.argv[2];
  if (!remoteDb) {
    console.error('Usage: node scripts/local-pull-new-from-target.cjs <remoteDb> [--work=letsrace] [--base=letsrace_baseline]');
    process.exit(1);
  }
  const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  const result = pullNewFromTarget(remoteDb, {
    work: arg('work') ?? 'letsrace',
    base: arg('base') ?? 'letsrace_baseline',
  });
  console.log(JSON.stringify(result));
}

module.exports = { pullNewFromTarget, TABLES };
