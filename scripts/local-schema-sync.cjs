/**
 * Sync pending Supabase SQL migrations onto local Postgres databases so local copies
 * (letsrace, letsrace_baseline, and disposable comparison targets) do not drift
 * behind production when new columns, tables, or functions are added.
 */
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const bin = process.env.LOCAL_PG_BIN || '/opt/homebrew/opt/postgresql@17/bin';
const DEFAULT_MIGRATIONS_DIR = path.resolve(__dirname, '..', 'supabase', 'migrations');
const DEFAULT_BASELINE_FLOOR = '20261105150000_pipeline_sync_batches.sql';
const SIBLING_DATABASES = ['letsrace_baseline', 'letsrace'];
const MIGRATION_FILE_RE = /^\d{8,14}_.+\.sql$/;

function runPsql(env, sql) {
  return execFileSync(path.join(bin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    env: { ...env, LC_ALL: 'en_US.UTF-8', PGTZ: 'UTC', PGCLIENTENCODING: 'UTF8' },
    input: sql,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function listMigrationFiles(migrationsDir = DEFAULT_MIGRATIONS_DIR) {
  if (!fs.existsSync(migrationsDir)) return null;
  return fs
    .readdirSync(migrationsDir)
    .filter(name => MIGRATION_FILE_RE.test(name))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function isAlreadyExistsError(error) {
  const detail = String(error?.stderr ?? error?.message ?? '');
  return (
    /\b42P07\b|\b42723\b|\b42701\b|\b42710\b/.test(detail) ||
    /\bERROR:\s+(?:relation|table|index|function|trigger|constraint|type|schema|policy)\s+"[^"]+"\s+already exists\b/i.test(detail) ||
    /\bERROR:\s+column\s+"[^"]+"\s+of relation\s+"[^"]+"\s+already exists\b/i.test(detail)
  );
}

function escapeLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

function ensureTrackingTable(env, execPsql = runPsql) {
  execPsql(
    env,
    [
      'create schema if not exists local_meta;',
      'create table if not exists local_meta.applied_migrations (',
      '  filename text primary key,',
      '  applied_at timestamptz not null default now()',
      ');',
      'create schema if not exists auth;',
      "create or replace function auth.uid() returns uuid language sql stable as 'select null::uuid';",
      "create or replace function auth.jwt() returns jsonb language sql stable as 'select ''{}''::jsonb';",
      "create or replace function auth.role() returns text language sql stable as 'select null::text';",
    ].join('\n'),
  );
}

function syncMigrations(env, options = {}) {
  const {
    migrationsDir = DEFAULT_MIGRATIONS_DIR,
    baselineFloor = DEFAULT_BASELINE_FLOOR,
    execPsql = runPsql,
    warn = console.warn,
    readFile = (filePath) => fs.readFileSync(filePath, 'utf8'),
  } = options;

  const dbName = env?.PGDATABASE || 'unknown';
  const files = listMigrationFiles(migrationsDir);
  if (files === null) {
    warn(`[local-schema-sync] Migrations directory not found: ${migrationsDir}; skipping migration sync for ${dbName}`);
    return { database: dbName, applied: [], seeded: [], skippedExisting: [], missingDir: true };
  }

  ensureTrackingTable(env, execPsql);

  const existingRows = execPsql(env, 'select filename from local_meta.applied_migrations order by filename;')
    .trim()
    .split('\n')
    .filter(Boolean);
  const appliedSet = new Set(existingRows);
  const isInitialBootstrap = appliedSet.size === 0;

  const seeded = [];
  if (isInitialBootstrap) {
    const preBaseline = files.filter(file => file < baselineFloor);
    if (preBaseline.length > 0) {
      const values = preBaseline.map(file => `(${escapeLiteral(file)})`).join(',\n  ');
      execPsql(
        env,
        `insert into local_meta.applied_migrations (filename) values\n  ${values}\non conflict (filename) do nothing;`,
      );
      seeded.push(...preBaseline);
    }
  }

  const pending = files.filter(file => file >= baselineFloor && !appliedSet.has(file));
  const applied = [];
  const skippedExisting = [];

  for (const filename of pending) {
    const filePath = path.join(migrationsDir, filename);
    const sql = readFile(filePath);
    const literal = escapeLiteral(filename);
    const statement = [
      'begin;',
      sql,
      ';',
      `insert into local_meta.applied_migrations (filename) values (${literal}) on conflict (filename) do nothing;`,
      'commit;',
    ].join('\n');

    try {
      execPsql(env, statement);
      applied.push(filename);
    } catch (error) {
      if (isInitialBootstrap && isAlreadyExistsError(error)) {
        execPsql(
          env,
          `insert into local_meta.applied_migrations (filename) values (${literal}) on conflict (filename) do nothing;`,
        );
        skippedExisting.push(filename);
        warn(`[local-schema-sync] Marked pre-existing migration ${filename} as applied on ${dbName}`);
      } else {
        const detail = String(error?.stderr ?? error?.message ?? '').trim();
        throw Error(`Failed applying migration ${filename} on ${dbName}: ${detail}`);
      }
    }
  }

  if (applied.length > 0 && dbName === 'letsrace') {
    try {
      execPsql(env, "notify pgrst, 'reload schema';");
    } catch {
      // Non-fatal if PostgREST is not listening.
    }
  }

  return { database: dbName, applied, seeded, skippedExisting, missingDir: false };
}

function syncLocalCluster(destinationEnv, options = {}) {
  const {
    siblingDatabases = SIBLING_DATABASES,
    execPsql = runPsql,
    warn = console.warn,
    migrationsDir = DEFAULT_MIGRATIONS_DIR,
    baselineFloor = DEFAULT_BASELINE_FLOOR,
    readFile,
  } = options;

  const results = [];
  const syncOpts = { migrationsDir, baselineFloor, execPsql, warn, ...(readFile ? { readFile } : {}) };

  const targetDb = destinationEnv?.PGDATABASE;
  const targets = [];
  if (targetDb) targets.push({ db: targetDb, env: destinationEnv });

  if (siblingDatabases.length > 0) {
    const candidates = siblingDatabases.filter(db => db !== targetDb);
    if (candidates.length > 0) {
      const listSql = `select datname from pg_database where datname in (${candidates.map(escapeLiteral).join(',')}) order by datname;`;
      let existingSiblings = [];
      try {
        existingSiblings = execPsql({ ...destinationEnv, PGDATABASE: 'postgres' }, listSql)
          .trim()
          .split('\n')
          .filter(Boolean);
      } catch (error) {
        warn(`[local-schema-sync] Could not list sibling databases: ${String(error?.message ?? error).split('\n')[0]}`);
      }
      for (const db of candidates) {
        if (existingSiblings.includes(db)) {
          targets.push({ db, env: { ...destinationEnv, PGDATABASE: db } });
        }
      }
    }
  }

  for (const target of targets) {
    results.push(syncMigrations(target.env, syncOpts));
  }
  return results;
}

if (require.main === module) {
  const dbs = process.argv.slice(2).filter(arg => !arg.startsWith('-'));
  const targets = dbs.length ? dbs : SIBLING_DATABASES;
  const baseEnv = {
    ...process.env,
    PGHOST: process.env.LOCAL_PG_HOST || '127.0.0.1',
    PGPORT: process.env.LOCAL_PG_PORT || '54329',
    PGUSER: process.env.LOCAL_PG_USER || 'postgres',
  };
  const results = targets.map(db => syncMigrations({ ...baseEnv, PGDATABASE: db }));
  console.log(JSON.stringify(results, null, 2));
}

module.exports = {
  DEFAULT_MIGRATIONS_DIR,
  DEFAULT_BASELINE_FLOOR,
  SIBLING_DATABASES,
  listMigrationFiles,
  isAlreadyExistsError,
  ensureTrackingTable,
  syncMigrations,
  syncLocalCluster,
};
