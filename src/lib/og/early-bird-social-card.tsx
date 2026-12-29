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

function resolveLocale(raw?: string | null): Locale {
  return raw && locales.includes(raw as Locale) ? (raw as Locale) : defaultLocale;
}

const COPY: Record<
  Locale,
  {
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

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "56px 56px 44px 56px",
          background: "#1c1917",
          color: "#fafaf9",
          fontFamily: "ui-sans-serif, system-ui, sans-serif",
        }}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 16, fontSize: 64, fontWeight: 900, letterSpacing: "-0.03em", lineHeight: 1.05 }}>
            <span>{headlineLead}</span>
            <span style={{ color: "#f59e0b" }}>{headlineAccent}</span>
          </div>
          <div style={{ fontSize: 26, color: "#d6d3d1", fontWeight: 500 }}>
            {subtitle}
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 14, flex: 1, justifyContent: "center", marginTop: 24, marginBottom: 24 }}>
          {races.length === 0 ? (
            <div style={{ fontSize: 28, color: "#a8a29e" }}>{c.empty}</div>
          ) : (
            races.map(({ event, offer }) => {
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
                    background: "#fafaf9",
                    color: "#1c1917",
                    borderRadius: 18,
                    padding: "16px 24px",
                    gap: 20,
                  }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: 20, flex: 1, minWidth: 0 }}>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        alignItems: "center",
                        justifyContent: "center",
                        width: 72,
                        height: 72,
                        borderRadius: 12,
                        border: "2px solid #e7e5e4",
                        borderTop: `7px solid ${accent}`,
                        background: "#ffffff",
                        flexShrink: 0,
                      }}
                    >
                      <span style={{ fontSize: 28, fontWeight: 900, lineHeight: 1 }}>{startDay}</span>
                      <span style={{ fontSize: 16, fontWeight: 600, color: "#78716c", marginTop: 2 }}>{startMon}</span>
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", minWidth: 0, flex: 1 }}>
                      <div style={{ fontSize: 27, fontWeight: 800, lineHeight: 1.15, color: "#1c1917", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {event.name}
                      </div>
                      <div style={{ fontSize: 20, color: "#57534e", marginTop: 4, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {subLine}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", flexShrink: 0 }}>
                    <div style={{ fontSize: 30, fontWeight: 900, color: "#1c1917", lineHeight: 1.1 }}>{cur}</div>
                    <div style={{ fontSize: 20, fontWeight: 700, color: "#b45309", marginTop: 3 }}>{next}</div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: "2px solid #292524", paddingTop: 22 }}>
          {/* eslint-disable-next-line @next/next/no-img-element -- ImageResponse renders PNG */}
          <img src={wordmark} alt="Let's Race" width={232} height={35} />
          <div style={{ fontSize: 24, fontWeight: 600, color: "#a8a29e" }}>letsrace.cz</div>
        </div>
      </div>
    ),
    { ...SOCIAL_CARD_SIZE, headers: opts.headers },
  );
}
