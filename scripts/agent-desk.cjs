/**
 * The agent's desk: where an agent working in its own session (Codex) picks up cases and hands
 * in answers. The Mac's cycle prepares the cases, checks every quote against its page and hands
 * what holds to the gate; the agent only ever touches this desk.
 *
 *   node scripts/agent-desk.cjs next [--max=5]          the next open cases, as JSON
 *   node scripts/agent-desk.cjs answer <case> <file>    hand in one answer (a JSON file)
 *   node scripts/agent-desk.cjs status                  what is open, answered today, and left of today's allowance
 *   node scripts/agent-desk.cjs check <query> [--season=YYYY] [--country=CC]  check whether a race, series or site is already in the catalogue
 *   node scripts/agent-desk.cjs repairs [--max=15]      sources no reader fits any more, for the reader-repair agent
 *
 * At most AGENT_DAILY_CASES (500 since 20 Nov 2026, the owner's order: the whole waiting queue; it was 20) answers a day, Prague time. An answer out of shape is refused
 * with the reason, and nothing is saved. A case already answered cannot be answered again.
 */
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { discoveryTarget, submissionPath, sourceUrls, MAX_URLS } = require('./agent-discovery.cjs');
const { answerRecords, classifyOutcome, followup, latestAnswer, sourceChanges, uncertainty } = require('./agent-followup.cjs');
const { checkAnswer, PROMPTS, RULES } = require('./agent-answer.cjs');

const data = process.env.LETSRACE_DATA_DIR || path.join(os.homedir(), 'Library/Application Support/LetsRace/data');
const cases = path.join(data, 'agent', 'cases'), answers = path.join(data, 'agent', 'answers');
const refusalsFile = path.join(answers, '.refusals.json');
const DAILY = Number(process.env.AGENT_DAILY_CASES) > 0 ? Number(process.env.AGENT_DAILY_CASES) : 500;
const pragueDay = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
const json = (file, fallback = null) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
const pgBin = () => process.env.LOCAL_PG_BIN || '/opt/homebrew/opt/postgresql@17/bin';
const pgQuery = (sql) => require('node:child_process').execFileSync(`${pgBin()}/psql`, ['-h', '127.0.0.1', '-p', '54329', '-U', 'postgres', '-d', 'letsrace', '-qAt', '-c', sql], { encoding: 'utf8', maxBuffer: 2 ** 24 }).trim();
const pgText = (value) => `convert_from(decode('${Buffer.from(String(value), 'utf8').toString('hex')}','hex'),'UTF8')`;

function parseMax(args, fallback, cap) {
  const raw = args.find(value => value.startsWith('--max='))?.slice(6);
  const parsed = raw === undefined ? fallback : Number(raw);
  const value = Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : fallback;
  return Math.min(value, cap);
}

function normalizeUrlKey(raw) {
  if (typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    u.hash = '';
    u.hostname = u.hostname.toLowerCase();
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return raw.trim().replace(/\/+$/, '');
  }
}

function readRefusalsToday(day = pragueDay()) {
  const all = json(refusalsFile, {});
  const map = all?.[day];
  return map && typeof map === 'object' && !Array.isArray(map) ? map : {};
}

function recordRefusal(caseId, day = pragueDay()) {
  const todayMap = { ...readRefusalsToday(day) };
  todayMap[caseId] = (Number(todayMap[caseId]) || 0) + 1;
  fs.mkdirSync(answers, { recursive: true });
  fs.writeFileSync(`${refusalsFile}.tmp`, JSON.stringify({ [day]: todayMap }));
  fs.renameSync(`${refusalsFile}.tmp`, refusalsFile);
}

function previousDiscoveryUrls(scopeDir) {
  const seen = new Set();
  if (!fs.existsSync(scopeDir)) return seen;
  for (const name of fs.readdirSync(scopeDir)) {
    if (!/^\d{4}-\d{2}-\d{2}\.json$/.test(name)) continue;
    const list = json(path.join(scopeDir, name), []);
    if (Array.isArray(list)) for (const u of list) seen.add(normalizeUrlKey(u));
  }
  return seen;
}

function activeWatchedUrls(urls) {
  if (!urls.length) return new Set();
  try {
    const hosts = [...new Set(urls.map(u => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } }).filter(Boolean))];
    if (!hosts.length) return new Set();
    const list = hosts.map(pgText).join(',');
    const raw = pgQuery(`select coalesce(json_agg(url),'[]') from public.watched_urls where status='active' and lower(split_part(split_part(regexp_replace(url, '^https?://', ''), '/', 1), ':', 1)) in (${list})`);
    return new Set(JSON.parse(raw || '[]').map(normalizeUrlKey));
  } catch { return new Set(); }
}

function state() {
  const index = json(path.join(cases, 'index.json'), []);
  const saved = fs.existsSync(answers) ? fs.readdirSync(answers).filter(name => /^[a-z]+-[0-9a-f]{8}\.json$/.test(name)).map(name => json(path.join(answers, name))).filter(Boolean) : [];
  const today = answerRecords(answers).filter(item => pragueDay(new Date(item.at)) === pragueDay()).length;
  const done = new Set(saved.map(item => item.case));
  return { open: index.filter(item => PROMPTS[item.kind] && !done.has(item.case)), today, left: Math.max(0, DAILY - today) };
}

function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'status') {
    const s = state();
    const refusalsToday = readRefusalsToday();
    const skippedRefusedToday = s.open.filter(item => (refusalsToday[item.case] ?? 0) >= 2).length;
    console.log(JSON.stringify({
      open: Math.max(0, s.open.length - skippedRefusedToday),
      answeredToday: s.today,
      leftToday: s.left,
      dailyLimit: DAILY,
      skippedRefusedToday,
    }));
    return;
  }
  if (command === 'discovery') {
    const day = pragueDay();
    const target = discoveryTarget(day);
    const file = submissionPath(data, day, target);
    if (!rest.length) {
      console.log(JSON.stringify({ ...target, maxUrls: MAX_URLS, submitted: fs.existsSync(file) }));
      return;
    }
    if (rest.length !== 1) throw Error('Usage: agent-desk.cjs discovery [file with a JSON array of URLs]');
    const requested = sourceUrls(JSON.parse(fs.readFileSync(rest[0], 'utf8')));
    const alreadySubmitted = previousDiscoveryUrls(path.dirname(file));
    const alreadyWatched = activeWatchedUrls(requested);
    const skipped = requested.filter(u => {
      const key = normalizeUrlKey(u);
      return alreadySubmitted.has(key) || alreadyWatched.has(key);
    });
    const urls = requested.filter(u => {
      const key = normalizeUrlKey(u);
      return !alreadySubmitted.has(key) && !alreadyWatched.has(key);
    });
    if (!urls.length && skipped.length) {
      console.log(JSON.stringify({ ...target, saved: false, skippedAlreadyCovered: skipped, message: 'All URLs already covered; slot still open' }));
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const temp = file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(urls), { flag: 'wx', mode: 0o600 });
    try { fs.linkSync(temp, file); }
    catch (error) {
      if (error.code === 'EEXIST') throw Error('Today’s discovery batch was already submitted');
      throw error;
    } finally { fs.unlinkSync(temp); }
    console.log(JSON.stringify({ ...target, submittedUrls: urls.length, ...(skipped.length ? { skippedAlreadyCovered: skipped } : {}) }));
    return;
  }
  if (command === 'next') {
    const today = pragueDay();
    const s = state();
    const max = Math.min(parseMax(rest, 5, 5), s.left);
    const refusalsToday = readRefusalsToday(today);
    const skippedRefusedToday = s.open.filter(item => (refusalsToday[item.case] ?? 0) >= 2).length;
    const selected = [];
    let skippedExpired = 0;
    for (const item of s.open) {
      if (selected.length >= max) break;
      if ((refusalsToday[item.case] ?? 0) >= 2) continue;
      const body = json(path.join(cases, `${item.case}.json`));
      if (!body) continue;
      if (item.kind !== 'find_next_date') {
        const expiry = body?.race?.end_date ?? body?.race?.date;
        if (typeof expiry === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(expiry) && expiry < today) {
          skippedExpired++;
          continue;
        }
      }
      selected.push({ item, body });
    }
    const ocr = json(path.join(answers, 'ocr.json'), {});
    const followupState = json(path.join(answers, 'followup-state.json'), {});
    let changesCache = null;
    const getChanges = () => {
      if (changesCache) return changesCache;
      const editions = fs.existsSync(data) ? fs.readdirSync(data).filter(name => /^organiser-check-\d{4}$/.test(name))
        .sort().reverse().map(name => path.join(data, name)).find(dir => fs.existsSync(path.join(dir, 'edition-status.json')) || fs.existsSync(path.join(dir, 'pages.jsonl'))) : null;
      changesCache = sourceChanges(editions);
      return changesCache;
    };
    const instructionsByKind = {};
    const batch = selected.map(({ item, body }) => {
      const name = item.case + '.json';
      const previous = latestAnswer(answers, name);
      const documents = ocr[item.case]?.answerAt === previous?.at ? ocr[item.case]?.documents : null;
      const showPrevious = previous && (
        ['unsure', 'not_announced', 'planned', 'not_published', 'none'].includes(previous.answer?.verdict)
        || !previous.answer?.verdict
        || previous.answer?.outcome === 'detail_source_missing'
        || previous.answer?.outcome === 'needs_other_source'
      );
      const plan = showPrevious ? followup(previous, body, getChanges(), ocr[item.case]) : null;
      const savedState = followupState[item.case];
      if (!instructionsByKind[item.kind]) instructionsByKind[item.kind] = PROMPTS[item.kind];
      return {
        ...body,
        ...(documents?.length ? { localOcr: documents } : {}),
        ...(showPrevious ? {
          previousReview: {
            checkedAt: previous.at,
            verdict: previous.answer?.verdict ?? null,
            reason: previous.answer?.verdict === 'unsure' ? uncertainty(previous.answer) : (plan?.reason ?? null),
            lastOutcome: plan?.lastOutcome ?? savedState?.lastOutcome ?? classifyOutcome(previous, body),
            nextCheckReason: plan?.nextCheckReason ?? savedState?.nextCheckReason ?? null,
            note: previous.answer?.note ?? null,
            checkAfter: plan?.checkAfter ?? previous.answer?.check_after ?? null,
            ...(previous.answer?.url ? { url: previous.answer.url } : {}),
            ...(previous.answer?.start_date ? { start_date: previous.answer.start_date } : {}),
            ...(previous.answer?.end_date ? { end_date: previous.answer.end_date } : {}),
          },
        } : {}),
      };
    });
    const open = max > 0 && selected.length < max
      ? selected.length
      : Math.max(selected.length, s.open.length - skippedRefusedToday - skippedExpired);
    console.log(JSON.stringify({
      leftToday: s.left,
      open,
      skippedRefusedToday,
      rules: RULES,
      instructionsByKind,
      cases: batch,
    }, null, 1));
    return;
  }
  if (command === 'answer') {
    const [name, file] = rest; if (!name || !file) throw Error('Usage: agent-desk.cjs answer <case> <file with the JSON answer>');
    if (!/^[a-z]+-[0-9a-f]{8}$/.test(name)) throw Error('Unknown case name');
    const body = json(path.join(cases, `${name}.json`)); if (!body) throw Error(`No such case: ${name}`);
    const target = path.join(answers, `${name}.json`); if (fs.existsSync(target)) throw Error(`${name} already has an answer`);
    const s = state();
    if (!s.left) throw Error(`Today's ${DAILY} answers are used up; come back tomorrow`);
    const checked = checkAnswer(body.kind, body, fs.readFileSync(file, 'utf8'));
    if (!checked.ok) {
      recordRefusal(name);
      throw Error(`Refused: ${checked.why}`);
    }
    fs.mkdirSync(answers, { recursive: true });
    fs.writeFileSync(`${target}.tmp`, JSON.stringify({ case: name, kind: body.kind, at: new Date().toISOString(), by: process.env.AGENT_NAME || 'codex', answer: checked.answer }, null, 1));
    fs.renameSync(`${target}.tmp`, target);
    console.log(JSON.stringify({ saved: name, verdict: checked.answer.verdict, leftToday: s.left - 1, open: Math.max(0, s.open.length - 1) }));
    return;
  }
  if (command === 'check') {
    const seasonArg = rest.find(value => value.startsWith('--season='))?.slice(9);
    const countryArg = rest.find(value => value.startsWith('--country='))?.slice(10)?.toUpperCase();
    const rawQuery = rest.filter(value => !value.startsWith('--')).join(' ').trim();
    if (!rawQuery || rawQuery.length < 2) throw Error('Usage: agent-desk.cjs check <race, series, or domain> [--season=YYYY] [--country=CC]');
    let needle = rawQuery;
    try {
      const parsed = new URL(rawQuery);
      needle = parsed.hostname.replace(/^www\./i, '');
    } catch {}
    const season = seasonArg && /^\d{4}$/.test(seasonArg) ? seasonArg : null;
    const country = countryArg && /^[A-Z]{2}$/.test(countryArg) ? countryArg : null;
    const qExpr = pgText(`%${needle}%`);
    const filters = ["e.merged_into_id is null", "e.status is distinct from 'hidden'"];
    if (season) filters.push(`e.season = '${season}'`);
    if (country) filters.push(`l.country_code = '${country}'`);
    const sql = `with matched as (
      select e.name, e.start_date, e.season, l.municipality, l.country_code as country, s.name as series, e.website_url, e.visibility
      from public.events e
      left join public.locations l on l.id = e.location_id
      left join public.series s on s.id = e.series_id
      where ${filters.join(' and ')}
        and (e.name ilike ${qExpr} or coalesce(e.search_text,'') ilike ${qExpr} or coalesce(s.name,'') ilike ${qExpr}
          or coalesce(e.website_url,'') ilike ${qExpr} or coalesce(e.regulations_url,'') ilike ${qExpr} or coalesce(e.registration_url,'') ilike ${qExpr})
      order by e.start_date asc
    ), series_hits as (
      select s.name, s.website_url, s.source_url, s.country_code as country
      from public.series s
      where s.name ilike ${qExpr} or coalesce(s.website_url,'') ilike ${qExpr} or coalesce(s.source_url,'') ilike ${qExpr}
      limit 10
    ), watched as (
      select w.url, w.kind, w.operational_state as state
      from public.watched_urls w
      where w.status = 'active' and w.url ilike ${qExpr}
      order by w.last_fetched_at desc nulls last
      limit 10
    )
    select json_build_object(
      'query', ${pgText(needle)},
      'eventCount', (select count(*) from matched),
      'events', coalesce((select json_agg(t) from (select * from matched limit 12) t), '[]'::json),
      'series', coalesce((select json_agg(s) from series_hits s), '[]'::json),
      'watchedUrls', coalesce((select json_agg(w) from watched w), '[]'::json)
    )`;
    console.log(pgQuery(sql));
    return;
  }
  if (command === 'repairs') {
    // Sources the readers cannot make sense of, most races at stake first. Read from the Mac's copy; nothing is changed.
    const sql = `select coalesce(json_agg(t),'[]') from (select w.url, w.kind, w.operational_state as state, w.last_extract_status as last_read, left(coalesce(w.last_error,''),200) as last_error, w.last_fetched_at,
      (select count(*) from public.event_sources x join public.events e on e.id=x.event_id where x.watched_url_id=w.id and e.merged_into_id is null) as races_from_it
      from public.watched_urls w where w.status='active' and (w.operational_state in ('unreadable','review','broken') or w.last_extract_status in ('needs_review','error'))
      order by 7 desc, w.last_fetched_at desc nulls last limit ${parseMax(rest, 20, 50)}) t`;
    console.log(pgQuery(sql));
    return;
  }
  throw Error('Commands: next [--max=N], answer <case> <file>, status, check <query> [--season=YYYY] [--country=CC], discovery [file], repairs [--max=N]');
}
try { main(); } catch (error) { console.error(error.message); process.exitCode = 1; }
