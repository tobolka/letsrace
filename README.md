# Let's Race

Map-first cycling race calendar and finder for kids and adults across Central Europe (CZ, SK, DE, AT, PL, CH, IT) — MTB, road, gravel, cyclocross, BMX and track.

- **Live site**: [letsrace.cz](https://letsrace.cz) ([Czech](https://letsrace.cz/cs) · [English](https://letsrace.cz/en) · [Slovak](https://letsrace.cz/sk) · [Polish](https://letsrace.cz/pl) · [German](https://letsrace.cz/de))
- **Embeddable race calendar & organiser badges**: [letsrace.cz/en/widget](https://letsrace.cz/en/widget) ([CZ](https://letsrace.cz/cs/widget))
- **Public iCal feed (`.ics`)**: [letsrace.cz/api/races.ics](https://letsrace.cz/api/races.ics)
- **Paid JSON API**: [letsrace.cz/docs/api](https://letsrace.cz/docs/api)

## Stack

- Next.js (App Router) + TypeScript on Cloudflare Workers
- Supabase (Postgres + PostGIS)
- Leaflet raster map (Carto Voyager tiles, a small custom runtime in `public/maps/light-v1`)
- Watcher with layered extraction (JSON-LD → host adapters → generic)
- Admin for owner tasks, user inbox, and **manual event create/edit with field locks**

## Hosting

Cloudflare Workers (OpenNext), not Vercel. Pushes to `main` deploy automatically; cron triggers run the daily jobs; secrets are Worker secrets. Read [docs/hosting.md](docs/hosting.md) for where things run, how to deploy, roll back and read logs.

## Setup

1. Copy `.env.example` → `.env.local` (a working `.env.local` is already prepared for the `letsrace` Supabase project).
2. Set `ADMIN_PASSWORD` and `ADMIN_SESSION_SECRET` (both required — no defaults).
3. Optional: add `SUPABASE_SERVICE_ROLE_KEY` from Supabase → Project Settings → API.
4. Install and run:

```bash
npm install
npm run dev
```

- Map: [http://localhost:3000/en](http://localhost:3000/en)
- Admin: [http://localhost:3000/admin](http://localhost:3000/admin)

## Admin features

- **Owner tasks** (`/admin`): items that need manual review or a decision
- **User inbox** (`/admin/inbox`): reported races, race proposals and organiser claims
- **Events catalogue** (`/admin/events`): search and filter events, edit scraped events and lock fields so the pipeline will not overwrite them
- **Add event manually** (`/admin/events/new`): URL + full field edit

## Watcher

`GET/POST /api/cron/watch` with `Authorization: Bearer $CRON_SECRET`

Polls due `watched_urls`, hashes content, extracts events, discovers child links, and respects locked overrides. Source reading and heavy browser/AI steps run on the Mac runner (`scripts/local-runner.cjs`), while scheduled server jobs run daily via Cloudflare Workers cron triggers (`wrangler.jsonc` — see [docs/hosting.md](docs/hosting.md)).

## Paid JSON API

Structured JSON endpoints under `/api/v1/*` (`GET /api/v1/events`, `GET /api/v1/events/[slug]`, `GET /api/v1/series`, `GET /api/v1/series/[slug]`) require a paid API key passed via `X-API-Key` or `Authorization: Bearer <key>`.

- Request access: `info@letsrace.cz` (docs at [letsrace.cz/docs/api](https://letsrace.cz/docs/api), spec at [letsrace.cz/openapi.json](https://letsrace.cz/openapi.json)).
- Configure keys via `API_KEYS` (comma-separated list) as a Cloudflare Worker secret (`npx wrangler secret put API_KEYS`) or in `.env.local` for local development.
- Internal `/api/events` and `/api/series` endpoints accept same-origin browser/Googlebot requests or a valid API key, while the website widget and `/api/races.ics` remain free and public.

## Locales

`cs` (default), `en`, `pl`, `sk`, `de` — race names stay in the original language.
