import { socialDiscipline } from "@/lib/social-discipline";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { format, parseISO } from "date-fns";
import { ImageResponse } from "next/og";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { defaultLocale, locales, type Locale } from "@/lib/i18n/messages";
import { WORDMARK_SVG } from "@/lib/og/wordmark-svg";
import { getSiteUrl } from "@/lib/seo";
import { formatFeeAmount, listEarlyBirdRaces, type EarlyBirdRace } from "@/lib/early-bird";
import { collectionPath } from "@/lib/localized-paths";
import { pragueIsoDate } from "@/lib/plan-digest";
import { racePlace } from "@/lib/race-place";

export const SOCIAL_CARD_SIZE = { width: 1080, height: 1080 };

export const wordmark = `data:image/svg+xml;base64,${Buffer.from(WORDMARK_SVG.replace("#C81D25", "#FFFFFF"), "utf8").toString("base64")}`;

export async function posterAsset(name: string) {
  const path = `/og/social/${name}`;
  if (typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers") {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const asset = await env.ASSETS?.fetch(new Request(new URL(path, getSiteUrl())));
    if (!asset?.ok) throw new Error(`Missing poster asset ${name}`);
    return asset.arrayBuffer();
  }
  return Uint8Array.from(readFileSync(join(process.cwd(), "public", path))).buffer;
}

function resolveLocale(raw?: string | null): Locale {
  return raw && locales.includes(raw as Locale) ? (raw as Locale) : defaultLocale;
}

const COPY: Record<
  Locale,
  {
    eyebrow: string;
    headlineLead: string;
    headlineAccent: string;
    subtitle: (n: number) => string;
    thenHigher: string;
    thenPrice: (p: string) => string;
    until: (d: string) => string;
    postIntro: string;
    postOutro: (url: string) => string;
    empty: string;
  }
> = {
  cs: {
    eyebrow: "SEZÓNA 2027 · LEVNĚJŠÍ STARTOVNÉ",
    headlineLead: "Brzy zdraží",
    headlineAccent: "startovné",
    subtitle: (n) => `${n} ${n === 1 ? "závod" : n < 5 ? "závody" : "závodů"} s levnější registrací`,
    thenHigher: "pak dráž",
    thenPrice: (p) => `pak ${p}`,
    until: (d) => `do ${d}`,
    postIntro: "Stejná trať, jiné startovné. U těchto závodů se blíží změna ceny. Přesný čas si ověř v registraci pořadatele.",
    postOutro: (url) => `Všechny závody s končícím levnějším startovným najdeš na ${url}`,
    empty: "Zatím bez závodů s blížícím se zdražením.",
  },
  en: {
    eyebrow: "2027 SEASON · EARLY-BIRD FEES",
    headlineLead: "Early-bird",
    headlineAccent: "ending soon",
    subtitle: (n) => `${n} races where entry fees rise soon`,
    thenHigher: "higher after",
    thenPrice: (p) => `then ${p}`,
    until: (d) => `until ${d}`,
    postIntro: "Already planning your race calendar? Register before the next price tier kicks in:",
    postOutro: (url) => `See all upcoming early-bird fee deadlines at ${url}`,
    empty: "No upcoming early-bird fee deadlines right now.",
  },
  sk: {
    eyebrow: "SEZÓNA 2027 · LACNEJŠIE ŠTARTOVNÉ",
    headlineLead: "Čoskoro zdražie",
    headlineAccent: "štartovné",
    subtitle: (n) => `${n} pretekov, kde sa oplatí prihlásiť včas`,
    thenHigher: "potom drahšie",
    thenPrice: (p) => `potom ${p}`,
    until: (d) => `do ${d}`,
    postIntro: "Ak už vieš, kam vyrazíš, prihlás sa včas. Pri týchto pretekoch čoskoro zdražie štartovné:",
    postOutro: (url) => `Všetky preteky s končiacim lacnejším štartovným nájdeš na ${url}`,
    empty: "Zatiaľ bez pretekov s blížiacim sa zdražením.",
  },
  pl: {
    eyebrow: "SEZON 2027 · TAŃSZE WPISOWE",
    headlineLead: "Wkrótce drożej",
    headlineAccent: "wpisowe",
    subtitle: (n) => `${n} wyścigów z kończącym się tańszym progiem`,
    thenHigher: "potem drożej",
    thenPrice: (p) => `potem ${p}`,
    until: (d) => `do ${d}`,
    postIntro: "Planujesz już starty? Zapisz się, zanim wzrośnie opłata startowa:",
    postOutro: (url) => `Wszystkie wyścigi z kończącym się tańszym wpisowym: ${url}`,
    empty: "Brak nadchodzących podwyżek wpisowego.",
  },
  de: {
    eyebrow: "SAISON 2027 · FRÜHBUCHER",
    headlineLead: "Frühbucher",
    headlineAccent: "endet bald",
    subtitle: (n) => `${n} Rennen, bei denen das Startgeld bald steigt`,
    thenHigher: "danach teurer",
    thenPrice: (p) => `danach ${p}`,
    until: (d) => `bis ${d}`,
    postIntro: "Steht dein Rennkalender schon? Bei diesen Rennen steigt bald das Startgeld:",
    postOutro: (url) => `Alle Frühbucher-Fristen im Überblick: ${url}`,
    empty: "Derzeit keine anstehenden Frühbucher-Fristen.",
  },
};

export function buildEarlyBirdPostText(opts: {
  races: EarlyBirdRace[];
  locale?: string | null;
  countryCode?: string | null;
}): string {
  const locale = resolveLocale(opts.locale);
  const c = COPY[locale];
  const df = dateFnsLocale(locale);
  const url = `https://letsrace.cz/${locale}/${collectionPath(locale, "early-bird", opts.countryCode)}`;

  if (opts.races.length === 0) return `${c.empty}\n\n${url}`;

  const lines = opts.races.map(({ event, offer }) => {
    const startDate = format(parseISO(event.startDate), "d. M.", { locale: df });
    const deadline = format(parseISO(offer.deadline), "d. M.", { locale: df });
    const place = [socialDiscipline(event.disciplines, locale), racePlace(event)].filter(Boolean).join(" · ");
    const cur = formatFeeAmount(offer.currentAmount, offer.currency, locale);
    const next = offer.nextAmount != null ? c.thenPrice(formatFeeAmount(offer.nextAmount, offer.currency, locale)) : c.thenHigher;
    return `• ${startDate} ${event.name}${place ? ` (${place})` : ""} — ${cur} ${c.until(deadline)} (${next})`;
  });

  return [c.postIntro, "", ...lines, "", c.postOutro(url)].join("\n");
}

export async function renderEarlyBirdSocialCard(opts: {
  locale?: string | null;
  countryCode?: string | null;
  maxDays?: number;
  limit?: number;
  headlineLead?: string | null;
  headlineAccent?: string | null;
  subtitle?: string | null;
  headers?: Record<string, string>;
}) {
  const locale = resolveLocale(opts.locale);
  const c = COPY[locale];
  const df = dateFnsLocale(locale);
  const today = pragueIsoDate(new Date());
  const limit = Math.min(Math.max(opts.limit ?? 6, 1), 6);
  const races = await listEarlyBirdRaces({
    today,
    countryCode: opts.countryCode?.toUpperCase() || null,
    maxDays: opts.maxDays ?? 60,
    limit,
  });

  const headlineLead = opts.headlineLead?.trim() || c.headlineLead;
  const headlineAccent = opts.headlineAccent?.trim() || c.headlineAccent;
  const subtitle = opts.subtitle?.trim() || c.subtitle(races.length);
  const shortUrl = `letsrace.cz/${locale}/${collectionPath(locale, "early-bird", opts.countryCode)}`;
  const [photo, semibold, black] = await Promise.all([
    posterAsset("rider.jpg"), posterAsset("Geist-SemiBold.ttf"), posterAsset("Geist-Black.ttf"),
  ]);
  const count = races.length;
  const dense = count > 4;
  const hero = [570, 600, 532, 446, 392, 330, 300][count];
  const red = "#d71924";
  const rowHeight = (1080 - hero - 90) / Math.max(1, count);
  const titleSize = Math.min(dense ? 73 : 96, 1060 / Math.min(24, Math.max(headlineLead.length, headlineAccent.length)));
  const nowrap = { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" } as const;

  return new ImageResponse(
    <div style={{ display: "flex", flexDirection: "column", width: "100%", height: "100%", background: "#faf9f5", color: "#151515", fontFamily: "Geist", fontWeight: 600 }}>
      <div style={{ display: "flex", flexDirection: "column", height: hero, background: "#171717", color: "white", padding: "30px 48px", justifyContent: "space-between", overflow: "hidden" }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse uses embedded image bytes */}
        <img alt="" src={`data:image/jpeg;base64,${Buffer.from(photo).toString("base64")}`} width={1080} height={hero} style={{ position: "absolute", top: 0, left: 0, objectFit: "cover" }} />
        <div style={{ position: "absolute", left: 0, top: 0, width: 1080, height: hero, backgroundImage: "linear-gradient(90deg, rgba(0,0,0,0.93), rgba(0,0,0,0.58) 50%, rgba(0,0,0,0.02) 80%)" }} />
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- wordmark */}
          <img alt="" width={226} height={34} src={wordmark} />
          <div style={{ display: "flex", background: "#171717", padding: "6px 15px", fontSize: 22, letterSpacing: 1 }}>{c.eyebrow.split(" · ")[0]}</div>
        </div>
        {!!count && <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-start", fontWeight: 900, fontSize: titleSize, letterSpacing: -3, lineHeight: 1.05 }}>
          <div style={{ ...nowrap, maxWidth: 970 }}>{headlineLead.toUpperCase()}</div>
          <div style={{ ...nowrap, maxWidth: 970, backgroundColor: red, padding: "0 18px 6px", marginLeft: -5, transform: "rotate(-2deg)" }}>{headlineAccent.toUpperCase()}</div>
        </div>}
        {!!count && (!dense || opts.subtitle) && <div style={{ ...nowrap, fontSize: 28, maxWidth: 960 }}>{subtitle}</div>}
      </div>
      {!count && <div style={{ display: "flex", flex: 1, alignItems: "center", justifyContent: "center", fontSize: 44, padding: 48, textAlign: "center" }}>{c.empty}</div>}
      {races.map(({ event, offer }, i) => {
        const deadline = format(parseISO(offer.deadline), "d. M.", { locale: df });
        const date = format(parseISO(event.startDate), "d. M.", { locale: df });
        const place = [socialDiscipline(event.disciplines, locale), racePlace(event)].filter(Boolean).join(" · ");
        const price = formatFeeAmount(offer.currentAmount, offer.currency, locale);
        const next = offer.nextAmount == null ? c.thenHigher : c.thenPrice(formatFeeAmount(offer.nextAmount, offer.currency, locale));
        const nameSize = Math.min(dense ? 33 : 41, Math.max(28, 1140 / event.name.length));
        return (
          <div key={event.id} style={{ display: "flex", alignItems: "center", margin: "0 45px", height: rowHeight, borderBottom: i === count - 1 ? "none" : "2px solid #d5d4ce" }}>
            <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", alignItems: "center", background: "#191919", color: "white", width: 126, height: dense ? 79 : 102, borderRadius: 9 }}>
              <span style={{ fontSize: 20, color: "#e5e4de" }}>{c.until("").trim().toUpperCase()}</span>
              <span style={{ fontSize: 34, letterSpacing: -1.5, fontWeight: 900 }}>{deadline}</span>
            </div>
            <div style={{ display: "flex", flexDirection: "column", width: 623, paddingLeft: 26, paddingRight: 10 }}>
              <div style={{ fontSize: nameSize, lineHeight: 1.1, fontWeight: 900, letterSpacing: -1, lineClamp: 2, overflow: "hidden" }}>{event.name}</div>
              <div style={{ ...nowrap, marginTop: 6, color: "#585752", fontSize: dense ? 23 : 27 }}>{[date, place].filter(Boolean).join("  ·  ")}</div>
            </div>
            <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: 241 }}>
              <span style={{ color: red, fontSize: Math.min(dense ? 43 : 52, 396 / price.length), fontWeight: 900, letterSpacing: -2 }}>{price}</span>
              <span style={{ fontSize: Math.min(26, 390 / next.length) }}>{next}</span>
            </div>
          </div>
        );
      })}
      <div style={{ display: "flex", height: 90, alignItems: "center", justifyContent: "space-between", padding: "0 45px", color: "white", background: "#161616", fontSize: 30 }}>
        <span>{shortUrl}</span>
        <div style={{ display: "flex" }}>{[0,1,2,3,4].map(i => <div key={i} style={{ width: 21, height: 38, background: red, marginLeft: 9, transform: "skewX(-20deg)" }} />)}</div>
      </div>
    </div>,
    { ...SOCIAL_CARD_SIZE, fonts: [
      { name: "Geist", data: semibold, weight: 600 },
      { name: "Geist", data: black, weight: 900 },
    ], headers: opts.headers },
  );
}
