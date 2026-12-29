import { readFileSync } from "node:fs";
import { join } from "node:path";
import { format, parseISO } from "date-fns";
import { ImageResponse } from "next/og";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { defaultLocale, locales, type Locale } from "@/lib/i18n/messages";
import { WORDMARK_SVG } from "@/lib/og/wordmark-svg";
import { disciplineColor } from "@/lib/map-visuals";
import { formatFeeAmount, listEarlyBirdRaces, type EarlyBirdRace } from "@/lib/early-bird";
import { collectionPath } from "@/lib/localized-paths";
import { pragueIsoDate } from "@/lib/plan-digest";
import { racePlace } from "@/lib/race-place";

export const SOCIAL_CARD_SIZE = { width: 1080, height: 1080 };

const wordmark = `data:image/svg+xml;base64,${Buffer.from(WORDMARK_SVG, "utf8").toString("base64")}`;

type SatoriFont = { name: string; data: ArrayBuffer; weight: 400 | 600 | 700; style: "normal" };
let cachedFonts: SatoriFont[] | null | undefined;

function loadGeistFonts(): SatoriFont[] | undefined {
  if (cachedFonts !== undefined) return cachedFonts ?? undefined;
  try {
    const dir = join(process.cwd(), "node_modules/geist/dist/fonts/geist-sans");
    const read = (file: string) => {
      const buf = readFileSync(join(dir, file));
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    };
    cachedFonts = [
      { name: "Geist", data: read("Geist-Regular.ttf"), weight: 400, style: "normal" },
      { name: "Geist", data: read("Geist-SemiBold.ttf"), weight: 600, style: "normal" },
      { name: "Geist", data: read("Geist-Bold.ttf"), weight: 700, style: "normal" },
    ];
    return cachedFonts;
  } catch {
    cachedFonts = null;
    return undefined;
  }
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
    subtitle: (n) => `${n} závodů, kde se vyplatí přihlásit včas`,
    thenHigher: "pak dráž",
    thenPrice: (p) => `pak ${p}`,
    until: (d) => `do ${d}`,
    postIntro: "Jestli už víš, kam letos vyrazíš, přihlas se včas. Tyhle závody brzy zdraží startovné:",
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
    const place = racePlace(event);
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
  const fonts = loadGeistFonts();

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "52px 60px 44px 60px",
          background: "#f7f7f5",
          color: "#111111",
          fontFamily: fonts ? "Geist, sans-serif" : "ui-sans-serif, system-ui, sans-serif",
          borderTop: "8px solid #c81e1e",
        }}
      >
        {/* Top brand bar */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders PNG */}
          <img src={wordmark} alt="Let's Race" width={206} height={31} />
          <div
            style={{
              fontSize: 16,
              fontWeight: 600,
              letterSpacing: "0.1em",
              color: "#71717a",
            }}
          >
            {c.eyebrow}
          </div>
        </div>

        {/* Editorial headline */}
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 28 }}>
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 16,
              fontSize: 60,
              fontWeight: 700,
              letterSpacing: "-0.04em",
              lineHeight: 1.05,
              color: "#111111",
            }}
          >
            <span>{headlineLead}</span>
            <span style={{ color: "#c81e1e" }}>{headlineAccent}</span>
          </div>
          <div style={{ fontSize: 23, color: "#52525b", fontWeight: 400 }}>{subtitle}</div>
        </div>

        {/* Unified Let's Race editorial list card */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            background: "#ffffff",
            border: "1px solid #e4e4e7",
            borderRadius: 22,
            marginTop: 28,
            marginBottom: 24,
            flex: 1,
            justifyContent: races.length === 0 ? "center" : "flex-start",
            overflow: "hidden",
            boxShadow: "0 2px 12px rgba(0, 0, 0, 0.04)",
          }}
        >
          {races.length === 0 ? (
            <div style={{ fontSize: 24, color: "#71717a", textAlign: "center", padding: 40 }}>
              {c.empty}
            </div>
          ) : (
            races.map(({ event, offer }, idx) => {
              const accent = disciplineColor(event.disciplines);
              const startDay = format(parseISO(event.startDate), "d", { locale: df });
              const startMon = format(parseISO(event.startDate), "LLL", { locale: df });
              const deadlineText = format(parseISO(offer.deadline), "d. M.", { locale: df });
              const place = racePlace(event);
              const cur = formatFeeAmount(offer.currentAmount, offer.currency, locale);
              const next =
                offer.nextAmount != null
                  ? c.thenPrice(formatFeeAmount(offer.nextAmount, offer.currency, locale))
                  : c.thenHigher;
              const subLine = [place, c.until(deadlineText)].filter(Boolean).join(" · ");

              return (
                <div
                  key={event.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "18px 28px",
                    gap: 20,
                    flex: 1,
                    borderTop: idx > 0 ? "1px solid #f0f0f2" : "none",
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 20, flex: 1, minWidth: 0 }}>
                    {/* Signature Let's Race vertical discipline bar + clean date */}
                    <div style={{ display: "flex", alignItems: "center", gap: 14, flexShrink: 0, width: 92 }}>
                      <div
                        style={{
                          width: 4,
                          height: 46,
                          borderRadius: 99,
                          background: accent,
                          flexShrink: 0,
                        }}
                      />
                      <div style={{ display: "flex", flexDirection: "column" }}>
                        <span style={{ fontSize: 26, fontWeight: 700, lineHeight: 1.05, color: "#111111" }}>
                          {startDay}.
                        </span>
                        <span style={{ fontSize: 16, fontWeight: 600, color: "#71717a", marginTop: 2 }}>
                          {startMon}
                        </span>
                      </div>
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                      <div
                        style={{
                          fontSize: 24,
                          fontWeight: 600,
                          lineHeight: 1.2,
                          letterSpacing: "-0.02em",
                          color: "#111111",
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {event.name}
                      </div>
                      <div
                        style={{
                          fontSize: 18,
                          fontWeight: 400,
                          color: "#71717a",
                          marginTop: 4,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {subLine}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0 }}>
                    <div
                      style={{
                        fontSize: 27,
                        fontWeight: 700,
                        letterSpacing: "-0.02em",
                        color: "#111111",
                        lineHeight: 1.1,
                      }}
                    >
                      {cur}
                    </div>
                    <div
                      style={{
                        fontSize: 17,
                        fontWeight: 600,
                        color: "#c81e1e",
                        marginTop: 4,
                      }}
                    >
                      {next}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Clean editorial footer */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <div style={{ fontSize: 19, fontWeight: 600, color: "#52525b" }}>{shortUrl}</div>
          <div style={{ fontSize: 17, fontWeight: 400, color: "#a1a1aa" }}>letsrace.cz</div>
        </div>
      </div>
    ),
    { ...SOCIAL_CARD_SIZE, ...(fonts ? { fonts } : {}), headers: opts.headers },
  );
}
