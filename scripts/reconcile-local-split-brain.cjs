/**
 * Reconcile local-only split-brain duplicate UUIDs in `work` against an authoritative
 * target database (`remoteDb`), never touching prod or baseline rows (`base`).
 *
 *   const { reconcileLocalDuplicates } = require('./reconcile-local-split-brain.cjs');
 *   reconcileLocalDuplicates(remoteDb, { work: 'letsrace', base: 'letsrace_baseline' });
 *
 *   node scripts/reconcile-local-split-brain.cjs [--work=letsrace] [--base=letsrace_baseline]
 */
const { execFileSync } = require('node:child_process');
const path = require('node:path');

const BIN = process.env.LOCAL_PG_BIN ?? '/opt/homebrew/opt/postgresql@17/bin';
const ENV = { ...process.env, LC_ALL: 'en_US.UTF-8', PGTZ: 'UTC' };
const defaultPsql = (database, sql) =>
  execFileSync(`${BIN}/psql`, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-d', database, '-qAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    input: `${sql}\n`,
    encoding: 'utf8',
    maxBuffer: 2 ** 31 - 1,
    env: ENV,
  });

const CHILD_EVENT_TABLES = ['event_sources', 'event_series', 'event_categories', 'event_facts', 'catalog_probes'];
const DELETE_BATCH_SIZE = 500;
const DB_NAME_RE = /^[A-Za-z0-9_]+$/;

const escapeSql = value => String(value).replaceAll("'", "''");
const quoteIdent = name => `"${String(name).replaceAll('"', '""')}"`;
const uuidArraySql = ids => `array[${ids.map(id => `'${escapeSql(id)}'::uuid`).join(',')}]`;

function chunkItems(items, maxCount = DELETE_BATCH_SIZE) {
  const chunks = [];
  for (let i = 0; i < items.length; i += maxCount) {
    chunks.push(items.slice(i, i + maxCount));
  }
  return chunks;
}

/**
 * Find local-only duplicate `series` (by slug) and `events` (by slug or fingerprint)
 * in `work` that collide with rows present in `remoteDb` and missing from `work`.
 * Remaps local `events.series_id` / `event_series.series_id` before deleting colliding
 * local-only series, and deletes child rows plus duplicate events inside one replica
 * transaction on `work`. Rows in `base` or `remoteDb` are never deleted.
 */
function reconcileLocalDuplicates(remoteDb, { work = 'letsrace', base = 'letsrace_baseline', psql = defaultPsql } = {}) {
  if (!remoteDb) throw Error('remoteDb is required');
  if (remoteDb === work) throw Error('remoteDb and work must be different databases');
  if (remoteDb === base) throw Error('remoteDb and base must be different databases');

  const seriesQuery = "select coalesce(json_agg(json_build_object('id', id, 'slug', slug)), '[]') from public.series";
  const remoteSeries = JSON.parse(psql(remoteDb, seriesQuery));
  const workSeries = JSON.parse(psql(work, seriesQuery));
  const baseSeriesIds = new Set(
    JSON.parse(psql(base, "select coalesce(json_agg(id), '[]') from public.series")).map(String),
  );

  const remoteSeriesIds = new Set(remoteSeries.map(row => String(row.id)));
  const workSeriesIds = new Set(workSeries.map(row => String(row.id)));
  const missingRemoteSeriesBySlug = new Map();
  for (const row of remoteSeries) {
    const id = String(row.id);
    if (!workSeriesIds.has(id) && typeof row.slug === 'string' && row.slug.length > 0) {
      missingRemoteSeriesBySlug.set(row.slug, id);
    }
  }

  const seriesRemaps = [];
  for (const row of workSeries) {
    const localId = String(row.id);
    if (baseSeriesIds.has(localId) || remoteSeriesIds.has(localId)) continue;
    if (typeof row.slug !== 'string' || !row.slug.length) continue;
    const remoteId = missingRemoteSeriesBySlug.get(row.slug);
    if (remoteId && remoteId !== localId) {
      seriesRemaps.push({ localId, remoteId });
    }
  }

  const eventsQuery = "select coalesce(json_agg(json_build_object('id', id, 'slug', slug, 'fingerprint', fingerprint)), '[]') from public.events";
  const remoteEvents = JSON.parse(psql(remoteDb, eventsQuery));
  const workEvents = JSON.parse(psql(work, eventsQuery));
  const baseEventIds = new Set(
    JSON.parse(psql(base, "select coalesce(json_agg(id), '[]') from public.events")).map(String),
  );

  const remoteEventIds = new Set(remoteEvents.map(row => String(row.id)));
  const workEventIds = new Set(workEvents.map(row => String(row.id)));
  const missingRemoteEvents = remoteEvents.filter(row => !workEventIds.has(String(row.id)));

  const missingSlugs = new Set();
  const missingFingerprints = new Set();
  for (const row of missingRemoteEvents) {
    if (typeof row.slug === 'string' && row.slug.length > 0) missingSlugs.add(row.slug);
    if (typeof row.fingerprint === 'string' && row.fingerprint.length > 0) missingFingerprints.add(row.fingerprint);
  }

  const deletedEventIds = [];
  for (const row of workEvents) {
    const id = String(row.id);
    if (baseEventIds.has(id) || remoteEventIds.has(id)) continue;
    const slugMatch = typeof row.slug === 'string' && row.slug.length > 0 && missingSlugs.has(row.slug);
    const fingerprintMatch =
      typeof row.fingerprint === 'string' && row.fingerprint.length > 0 && missingFingerprints.has(row.fingerprint);
    if (slugMatch || fingerprintMatch) {
      deletedEventIds.push(id);
    }
  }

  if (seriesRemaps.length || deletedEventIds.length) {
    const statements = ['begin;', 'set local session_replication_role = replica;'];

    if (seriesRemaps.length) {
      const valuesSql = seriesRemaps
        .map(({ localId, remoteId }) => `('${escapeSql(localId)}'::uuid, '${escapeSql(remoteId)}'::uuid)`)
        .join(', ');
      const localSeriesArray = uuidArraySql(seriesRemaps.map(r => r.localId));

      statements.push(
        `update public.events e set series_id = m.remote_id from (values ${valuesSql}) as m(local_id, remote_id) where e.series_id = m.local_id;`,
      );
      statements.push(
        `delete from public.event_series es using (values ${valuesSql}) as m(local_id, remote_id) where es.series_id = m.local_id and exists (select 1 from public.event_series tgt where tgt.event_id = es.event_id and tgt.series_id = m.remote_id);`,
      );
      statements.push(
        `update public.event_series es set series_id = m.remote_id from (values ${valuesSql}) as m(local_id, remote_id) where es.series_id = m.local_id;`,
      );
      statements.push(`delete from public.series where id = any(${localSeriesArray});`);
    }

    for (const chunk of chunkItems(deletedEventIds)) {
      const idArray = uuidArraySql(chunk);
      for (const childTable of CHILD_EVENT_TABLES) {
        statements.push(`delete from public.${childTable} where event_id = any(${idArray});`);
      }
      statements.push(`delete from public.events where id = any(${idArray});`);
    }

    statements.push('commit;');
    psql(work, statements.join('\n'));
  }

  return {
    reconciledEvents: deletedEventIds.length,
    reconciledSeries: seriesRemaps.length,
    deletedEventIds,
  };
}

function runStandaloneCli({ work = 'letsrace', base = 'letsrace_baseline' } = {}) {
  if (!DB_NAME_RE.test(work) || !DB_NAME_RE.test(base)) {
    throw Error('Invalid database name');
  }
  const { COPY } = require('./local-pull.cjs');
  const { pullNewFromTarget } = require('./local-pull-new-from-target.cjs');

  const remote = `letsrace_auto_${process.pid}_${Date.now()}`;
  try {
    defaultPsql('postgres', `create database ${quoteIdent(remote)} template ${quoteIdent(base)};`);
    defaultPsql(remote, `truncate ${COPY.map(t => `public.${quoteIdent(t)}`).join(',')} restart identity cascade;`);
    const deltaOutput = execFileSync(
      process.execPath,
      [path.join(__dirname, 'local-target-delta.cjs'), remote],
      { encoding: 'utf8', maxBuffer: 2 ** 28, env: ENV },
    ).trim();
    const targetDelta = JSON.parse(deltaOutput);
    const reconciled = reconcileLocalDuplicates(remote, { work, base });
    const pulled = pullNewFromTarget(remote, { work, base });
    return { remote, work, base, targetDelta, reconciled, pulled };
  } finally {
    try {
      defaultPsql('postgres', `drop database if exists ${quoteIdent(remote)} with (force);`);
    } catch (err) {
      console.error(`Failed to drop disposable database ${remote}: ${err.message}`);
    }
  }
}

module.exports = { reconcileLocalDuplicates, CHILD_EVENT_TABLES };

if (require.main === module) {
  const arg = name => process.argv.find(value => value.startsWith(`--${name}=`))?.slice(name.length + 3);
  const summary = runStandaloneCli({
    work: arg('work') ?? 'letsrace',
    base: arg('base') ?? 'letsrace_baseline',
  });
  console.log(JSON.stringify(summary, null, 2));
}
