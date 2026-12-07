// Rebuild the disposable comparison database from one consistent server snapshot.
// Upload the hashes already held by the Mac; download only added, edited or removed rows.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {execFileSync} = require('node:child_process');
const {randomUUID, createHash} = require('node:crypto');
const {TARGET, checkTables, serverEnvironment} = require('./local-pull.cjs');
const {SIBLING_DATABASES, syncLocalCluster} = require('./local-schema-sync.cjs');
const bin = process.env.LOCAL_PG_BIN || '/opt/homebrew/opt/postgresql@17/bin';
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const digest = value => createHash('sha256').update(value).digest('hex');
const escape = value => value === null ? '\\N' : value.replaceAll('\\','\\\\').replaceAll('\t','\\t').replaceAll('\r','\\r').replaceAll('\n','\\n');

function psql(env, sql) {
  return execFileSync(path.join(bin, 'psql'), ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-f', '-'], {
    env: {...env, PGCLIENTENCODING: 'UTF8'}, input: sql, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['pipe','pipe','pipe']
  });
}

function readCache(cacheFile, tables) {
  let cache;
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); }
  catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
  if (!cache || typeof cache !== 'object' || Array.isArray(cache)) return {};
  for (const table of tables) {
    const entry = cache[table];
    const columns = entry?.columns;
    const rows = entry?.rows;
    if (!Array.isArray(columns) || columns.some(column => typeof column !== 'string')) return {};
    if (!rows || typeof rows !== 'object' || Array.isArray(rows)) return {};
    for (const [key, payload] of Object.entries(rows)) {
      if (typeof payload !== 'string' || digest(payload) !== key) return {};
      let values;
      try { values = JSON.parse(payload); }
      catch { return {}; }
      if (!Array.isArray(values) || values.length !== columns.length) return {};
    }
  }
  return cache;
}

function intersectColumns(sourceColumns, targetColumns) {
  const targetSet = new Set(targetColumns);
  const columns = [];
  const indices = [];
  const missing = [];
  for (let i = 0; i < sourceColumns.length; i++) {
    const column = sourceColumns[i];
    if (targetSet.has(column)) {
      columns.push(column);
      indices.push(i);
    } else {
      missing.push(column);
    }
  }
  return {columns, indices, missing};
}

function syncTarget(source, destination, cacheFile, tables = TARGET, options = {}) {
  const runPsql = options.runPsql || psql;
  const warn = options.warn || console.warn;
  const shouldSyncSchema = options.syncSchema ?? !options.runPsql;
  if (shouldSyncSchema) {
    syncLocalCluster(destination, {
      siblingDatabases: options.siblingDatabases ?? SIBLING_DATABASES,
      migrationsDir: options.migrationsDir,
      execPsql: runPsql,
      warn,
    });
  }
  const cache = readCache(cacheFile, tables);
  const sql = ['begin isolation level repeatable read read only;', "set local time zone 'UTC';", "set local datestyle='ISO, YMD';"];
  for (const table of tables) {
    // All relation names are from the fixed non-personal allowlist. Column type output
    // functions preserve bigint, JSON, timestamps, arrays and PostGIS geography for COPY.
    const hashes = Object.keys(cache[table]?.rows || {});
    // Keep uploaded hashes out of the generated SQL that psql reads back via \gexec.
    sql.push("set local letsrace.previous_hashes = '" + hashes.join(',') + "';");
    const rel = 'public.' + quote(table);
    const attrs = "from pg_attribute where attrelid='" + rel + "'::regclass and attnum>0 and not attisdropped and attgenerated=''";
    sql.push("select json_build_array('columns','"+table+"',array_agg(attname order by attnum)) "+attrs+";");
    // Generate the select list from the same transaction as the data (including empty tables).
    // Pass old hashes as an array, so even a changed primary key or a deletion is detected.
    sql.push(`select format($statement$
      with current_rows as materialized (
        select payload, encode(sha256(convert_to(payload,'UTF8')),'hex') as hash
        from (select array_to_json(array[%s]::text[])::text as payload from ${rel}) data
      ), previous as (select unnest(string_to_array(current_setting('letsrace.previous_hashes'), ',')) as hash)
      select json_build_array('delta','${table}',coalesce(c.hash,p.hash),c.payload)
      from current_rows c full join previous p using(hash) where c.hash is null or p.hash is null
      $statement$,string_agg(format('%I::text',attname),',' order by attnum)) ${attrs}
      \\gexec`);
  }
  sql.push('commit;');
  const response = runPsql(source, sql.join('\n'));
  let received = 0, removed = 0;
  for (const line of response.trimEnd().split('\n')) {
    const [kind, table, key, payload] = JSON.parse(line);
    if (kind === 'columns') {
      (cache[table] ||= {rows:{}}).columns = key;
    } else if (payload === null) {
      delete cache[table].rows[key]; removed++;
    } else {
      if (digest(payload) !== key) throw Error('Row checksum mismatch in ' + table);
      cache[table].rows[key] = payload; received++;
    }
  }
  const tableLiterals = tables.map(t => "'" + t.replaceAll("'", "''") + "'").join(',');
  const targetColSql =
    "select json_build_array(c.relname, coalesce((select json_agg(a.attname order by a.attnum) " +
    "from pg_attribute a where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''), '[]'::json)) " +
    "from pg_class c join pg_namespace n on n.oid = c.relnamespace " +
    "where n.nspname = 'public' and c.relname in (" + tableLiterals + ");";
  const targetColumnsByTable = new Map();
  const targetColResponse = runPsql(destination, targetColSql).trimEnd();
  if (targetColResponse) {
    for (const line of targetColResponse.split('\n')) {
      const [table, cols] = JSON.parse(line);
      targetColumnsByTable.set(table, cols);
    }
  }
  const copy = ['begin;', 'set local session_replication_role=replica;', "set local time zone 'UTC';", "set local datestyle='ISO, YMD';"];
  for (const table of tables) {
    const {columns, rows} = cache[table];
    if (!targetColumnsByTable.has(table)) {
      throw Error(`Target table public.${table} does not exist locally`);
    }
    const {columns: copyColumns, indices, missing} = intersectColumns(columns, targetColumnsByTable.get(table));
    if (missing.length) {
      warn(`[local-target-delta] Skipping ${missing.length} column(s) missing in local public.${table}: ${missing.join(', ')}`);
    }
    if (!copyColumns.length) {
      throw Error(`No overlapping columns between production and local public.${table}`);
    }
    copy.push('copy public.'+quote(table)+' ('+copyColumns.map(quote).join(',')+') from stdin;');
    const fullRow = indices.length === columns.length;
    for (const payload of Object.values(rows)) {
      const values = JSON.parse(payload);
      const projected = fullRow ? values : indices.map(i => values[i]);
      copy.push(projected.map(escape).join('\t'));
    }
    copy.push('\\.');
  }
  copy.push('commit;');
  runPsql(destination, copy.join('\n')+'\n');
  fs.mkdirSync(path.dirname(cacheFile), {recursive:true, mode:0o700});
  const tmp = cacheFile+'.'+randomUUID();
  try {
    fs.writeFileSync(tmp, JSON.stringify(cache), {mode:0o600});
    fs.renameSync(tmp, cacheFile);
  } finally { fs.rmSync(tmp, {force:true}); }
  return {received, removed, responseBytes:Buffer.byteLength(response)};
}

if (require.main === module) {
  const name = process.argv[2];
  if (!/^letsrace_auto_\d+_\d+$/.test(name)) throw Error('Expected disposable comparison database');
  const source = serverEnvironment();
  checkTables(source);
  const data = process.env.LETSRACE_DATA_DIR || path.join(os.homedir(),'Library/Application Support/LetsRace/data');
  const directory = process.env.LOCAL_COPY_DIR ?? path.join(data, 'local-copy');
  const destination = {...process.env, PGHOST:'127.0.0.1', PGPORT:'54329', PGUSER:'postgres', PGDATABASE:name};
  console.log(JSON.stringify(syncTarget(source,destination,path.join(directory,'target-rows-v1.json'))));
}
module.exports = {syncTarget, digest, escape, readCache, intersectColumns};
