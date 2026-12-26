# Hosting: Cloudflare Workers

Let's Race runs on **Cloudflare Workers** (Next.js through OpenNext). Since 2026-11-20 nothing
runs on Vercel; the old Vercel projects are paused and can be deleted (not before 2026-11-27).
This is the one page to read for "where does it run and how do I change it".

## What runs where

| Part | Where | Notes |
| --- | --- | --- |
| Website, API, admin | Worker `letsrace` on the owner's Cloudflare account | Domains `letsrace.cz` and `www.letsrace.cz` (custom domains in `wrangler.jsonc`); `www` redirects to the apex in `next.config.ts` |
| Database, sign-in | Supabase project `xlomrxswdcekarazaahx` (Frankfurt) | Unchanged |
| E-mail | Resend (sender `zavody@letsrace.cz`) | Unchanged |
| Analytics | Worker `umami` (repo `tobolka/umami-analytics`), `stats.letsrace.cz`, Neon database | Tracker loads only when `NEXT_PUBLIC_DEPLOY_ENV=production` (`src/components/analytics/umami.tsx`) |
| Pipeline (reading sources, AI) | The owner's Mac plus GitHub Actions | Talks to the Worker with `CRON_SECRET` (`scripts/local-runner.cjs`) |
| DNS | Cloudflare zone `letsrace.cz` | Mail and `_agents` records stay as they were |

## Deploying

- Every push to `main` is built and deployed by **Cloudflare Workers Builds** (Cloudflare →
  Workers & Pages → `letsrace` → Deployments). Build `npm run build:cloudflare`, deploy
  `npm run deploy:cloudflare`. A build takes about 3 minutes.
- By hand (needs `wrangler login`): `npm run build:cloudflare && npx opennextjs-cloudflare deploy`.
- Roll back: Cloudflare → `letsrace` → Deployments → pick an earlier version → Rollback, or
  `npx wrangler rollback`.
- Each deploy starts with an empty page cache (the cache key includes the deployment id), so
  group app changes into one push. Docs, reports and agent/CI files do not rebuild the site:
  `docs/**`, `reports/**`, `.agents/**` and `.github/**` are excluded under Worker → Settings → Builds →
  Build watch paths. On 2026-12-01 the exclusions were extended to `scripts/local-*.cjs`, `scripts/test-*.cjs`, `macos/**`, `AGENTS.md`, `CLAUDE.md` and `.codex/**`. `scripts/**` is not excluded: the build uses it.
- The bundle is about 7.3 MB gzipped; the Workers Paid limit is 10 MB. If a deploy fails with
  a size error, look at what was newly imported into server code.

## Configuration and secrets

- **Public values** (`NEXT_PUBLIC_*`, the Supabase URL and publishable keys, budget switches) are in
  `wrangler.jsonc` `vars`. `NEXT_PUBLIC_*` values are inlined at build time, so a change needs a deploy.
- **Secrets** are Worker secrets, never in the repo: `CRON_SECRET`, `EMAIL_LINK_SECRET`,
  `RESEND_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`. Set with `npx wrangler secret put NAME` or in the
  dashboard (Worker → Settings → Variables and secrets). Do not paste secrets into chat.
- `CRON_SECRET` must equal the value in `.env.local` on the Mac, or the pipeline's calls to
  `/api/cron/*` and `/api/ops/*` answer 401. After changing one, change the other.
- Old e-mail links (unsubscribe) signed with a former `EMAIL_LINK_SECRET` stop working when it changes.
- `SERVERLESS_RUNTIME=1` and `isServerless()` (`src/lib/runtime.ts`) mean "no browser, no disk";
  the pipeline on the Mac is the opposite. `process.env.VERCEL` no longer exists.

## Scheduled jobs

Cloudflare cron triggers (UTC) call the Worker's own routes with `CRON_SECRET`
(`cloudflare-worker.ts`, schedules in `wrangler.jsonc`):

| Cron | Route |
| --- | --- |
| `10 4 * * *` | `/api/cron/weather-history` |
| `0 4 * * 3` | `/api/cron/digest` |
| `15 5 * * *` | `/api/cron/catalog` |
| `30 5 * * *` | `/api/cron/public-refresh` |
| `40 5 * * *` | `/api/cron/publication` |
| `45 5 * * *` | `/api/cron/alerts` |
| `0 6 * * *` | `/api/cron/owner-mail` |

Each run may use up to 5 minutes of CPU (`limits.cpu_ms`). A failed run shows in the Worker's
logs; check the effect in the database (for example `weather_history_attempts.started_at`).

## Caching

- Incremental and `unstable_cache` entries live in the R2 bucket `letsrace-inc-cache`
  (`NEXT_INC_CACHE_R2_BUCKET` via `withRegionalCache(r2IncrementalCache, { mode: "long-lived" })`
  in `open-next.config.ts`).
- `cloudflare-worker.ts` keeps public pages and API answers in the Workers cache for as long as
  `CDN-Cache-Control: public, s-maxage=N` says, capped at 30 minutes. There is no tag-based purge:
  a change reaches visitors after at most that time. Look for the response header `x-edge-cache: HIT`.
- Images are plain `<img>`; there is no image optimiser (`images.unoptimized`).

## Protection and cost

- Workers Paid plan, 5 USD a month: 10 million requests and 30 million CPU milliseconds included, then
  0.30 USD per million requests and 0.02 USD per million CPU ms. Watch Workers & Pages → `letsrace` → Metrics.
- Rate limit rule on the zone (Security → Security rules): 100 requests per 10 seconds per IP on
  `letsrace.cz` and `www`, then block for 10 seconds. `stats.` is excluded.
- Custom rule "Block heavy AI and SEO crawlers" (updated 2026-12-18): hard `block` at the edge on
  `letsrace.cz`, `www.letsrace.cz` and `stats.letsrace.cz` for heavy AI training, web-indexing,
  unneeded regional (Baidu) and SEO backlink crawlers (`meta-webindexer`, `meta-externalagent`,
  `exasearchbot`, `epochal-search`, `bytespider`, `baiduspider`, `gptbot`, `claudebot`, `ccbot`,
  `amazonbot`, `amzn-searchbot`, `reflectionbot`, `semrushbot`, `ahrefsbot`, `mj12bot`, `dotbot`,
  `blexbot`, `dataforseobot`, `serankingbacklinksbot`, `petalbot`, `barkrowler`) without touching
  search engines (`Googlebot`, `Bingbot`, `Applebot`, `SeznamBot`), `OAI-SearchBot`, or social link
  previews (`facebookexternalhit`).
- Custom rule "Block verified bots on stats.letsrace.cz" (added 2026-12-18): hard `block` on
  `stats.letsrace.cz` for `cf.client.bot`, so headless search-engine renderers cannot inflate Umami
  analytics.
- Custom rule "Block outside Europe (except verified bots & OG previewers)" (tightened from Managed
  Challenge to hard `block` on 2026-12-26): hard `block` on `letsrace.cz`, `www.letsrace.cz`, and
  `stats.letsrace.cz` for every visitor outside Europe (`ip.src.continent ne "EU"`), except verified
  bots (`cf.client.bot`), `/api/cron/`, `/api/ops/` (which require `CRON_SECRET` and are called by
  the Worker's own scheduled triggers from Cloudflare's US egress IP), known OG/social link
  previewers (including `opengraph.xyz` IPs), and OG image paths (`/og/`, `/race-card/`,
  `opengraph-image`). Stops non-EU/US headless Chrome proxy scrapers that previously solved Managed
  Challenge while letting search engines (`Googlebot`, `Bingbot`, `Applebot`, `SeznamBot`), internal
  cron/ops calls, and social share previews through.
- Custom rule "Block EU cloud/datacenter scrapers (except verified bots & OG previewers)"
  (tightened from Managed Challenge to hard `block` and expanded on 2026-12-26): hard `block` on
  `letsrace.cz`, `www.letsrace.cz`, and `stats.letsrace.cz` for EU requests coming from major
  cloud/hosting/proxy ASNs (AWS, Google Cloud `AS396982` — never Googlebot's `AS15169`,
  DigitalOcean, Hetzner, OVH, Linode, Vultr, Oracle Cloud, Alibaba, Tencent, Contabo, M247,
  LonConnect `AS212286`, Web2Objects `AS62874`, UAB code200 `AS209709`), excluding verified bots
  (`cf.client.bot`), `/api/cron/`, `/api/ops/`, and OG previewers/paths. Stops headless EU
  cloud/proxy scrapers without blocking real riders or search engines.
- Bot Fight Mode and AI Crawl Control `ai_training` block are off on purpose: Bot Fight Mode cannot
  be bypassed and blocks the Mac's calls and OG previewers; Cloudflare's managed `ai_training: block`
  rule blocks Googlebot, Bingbot and Applebot because they share dual-purpose crawlers. `robots.txt`
  (`src/app/robots.txt/route.ts`) keeps heavy crawlers to useful pages.

## Looking at problems

- Live logs: `npx wrangler tail letsrace --format pretty`.
- Errors in the dashboard: Workers & Pages → `letsrace` → Observability.
- Status code mismatch after a deploy: compare `https://letsrace.tobolka.workers.dev/<path>` with the live host.

## What is different from Vercel

No ISR tag purge, no Vercel Analytics or Speed Insights, no `Vercel-*` response headers, no build-time
database migrations, no per-branch preview deployments, no `vercel.json` (cron triggers are in
`wrangler.jsonc`). Older notes in `docs/` that mention Vercel describe the past and say so at the top.
