---
name: add-from-poster
description: Add or update races from an organiser's announcement the pipeline may not read itself — a Facebook or Instagram post, a poster image, a PDF pasted in chat. Use when the owner sends a poster or a facebook.com / instagram.com link with race dates ("přidej", "další", a bare poster). Publishes in the same run and refreshes the public pages.
---

# Add races from a poster or a Facebook post

The pipeline never reads Facebook, Instagram or any page behind a sign-in or robot check (AGENTS.md). The owner reads them and sends the picture and the link; you file what it says. Do it all in one run: the owner expects the races on letsrace.cz when you finish.

## 1. Read the poster

From the image (not the page — do not try to open facebook.com): every dated item, the place, the series name, the classes and the timetable. Leave out what is not a race (awards evenings, "vyhlášení", club meetings). Copy each race's line word for word: it becomes the stored quote.

## 2. Find what is already there

For every race, look for (a) a record on the same day and (b) the previous edition. Query with a small `tmp/*.ts` script using `createServerSupabase()` (read `.env.local` the way `scripts/add-announced-races.ts` does), and delete it afterwards:

- `series` by name (`ilike`), then its rounds via `event_series` → previous editions with their `slug`, `location_id`, venue.
- `events` with `ilike` on the distinctive words of the name and on the organiser's website, any year, `merged_into_id is null`.
- Same-day records are listed by the script anyway (step 4); you only need the slugs.

Read the previous edition's regulations on the organiser's own website (not Facebook) when it has them: they tell you the venue and confirm the classes are the same every round.

## 3. Write the announcement file

`reports/announced/<YYYY-MM-DD>-<short-name>.json`, in the shape of `Announcement` in `src/lib/catalog/announced-races.ts`:

```json
{
  "source": "https://www.facebook.com/Ustimtbcup",
  "facebook": "https://www.facebook.com/Ustimtbcup",
  "website": "https://www.ustimtbcup.cz/",
  "series": "elimon-usti-mtb-cup",
  "races": [
    { "start": "2027-05-23", "name": "ELIMON XC Střížák + časovka — Velká cena Ústí",
      "quote": "ELIMON ÚSTÍ MTB CUP 2027: 23. 5. 2027 XC STŘÍŽÁK + ČASOVKA – VELKÁ CENA ÚSTÍ",
      "previous": "elimon-xc-strizak-2026", "disciplines": ["xco"] },
    { "start": "2026-11-28", "name": "Cyklokros Zábřeh", "quote": "…",
      "update": "odersky-pohar-zabreh-na-morave-velke-finale-2026",
      "classes": ["odrážedla 0–6 let", "jízdní kola 6–10 let", "žáci, žačky 11–14 let"] }
  ]
}
```

- `source`: the link the owner sent. `facebook`: the organiser's or race's page (not a single post) when you know it; it is shown on the race card and, when the series has none, on the series.
- `website`: only a year-neutral organiser site. Never a link with last year in it.
- Each race needs `previous` (new edition of a known race), `update` (a record that already is this race) or `locationId` + `disciplines` (truly new race; find or create the location first).
- `classes`: only when the poster prints them; they become confirmed categories. Otherwise the previous edition's categories are carried over as "as last year".
- Name: the organiser's words in normal case, with the round's distinguishing part ("— Krajský přebor …"). Not the series name alone.
- Never put fees, registration or regulations from last year in the file. Add `registrationUrl` / `regulationsUrl` only when this edition's are published.

## 4. Dry run, decide, write

```bash
npx tsx scripts/add-announced-races.ts reports/announced/<file>.json --dry
```

Every same-day record with a similar name, the same venue or within 15 km is listed, hidden ones too. A race with such neighbours is blocked until the file says `"update": "<slug>"` (it is the same race — usually a series round named differently) or `"isNew": true` (you checked: a different race). Then run without `--dry`.

The script locks the confirmed fields, attaches the series, stores the source and the quote as facts, and marks inherited facts as from the previous edition.

## 5. Publish and check

- New pages are live at once. Changed pages need their cached copy expired: the script asks for it; the claim allows one batch an hour, so when it says "next hourly slot HH:MM", start `npx tsx scripts/request-public-refreshes.ts` in the background at that time (the Mac cycle may take it first; that is fine). The edge cache adds up to 30 minutes.
- Check a handful of pages with `curl -sL https://letsrace.cz/cs/zavod/<slug>`: title, series, categories, the Facebook row. Never hundreds.
- Nothing about individual races goes into the release notes.

## 6. Report

To the owner, in Czech, plainly: which races are on the site (links), which were updates of existing records, what is carried over from last year, what is still missing (regulations, registration) and that the organiser's website is watched for it. Mention any data you corrected on the way.
