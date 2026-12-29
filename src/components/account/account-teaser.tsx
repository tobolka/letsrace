"use client";

import { useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from "date-fns";
import { Bell, CalendarDays, Check, Trash2 } from "lucide-react";
import { TeaserArt } from "@/components/account/teasers/teaser-art";
import { Button } from "@/components/ui/button";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { asLocale, type Locale } from "@/lib/i18n/messages";
import { teaserMessagesFor, type TeaserKey } from "@/lib/i18n/teasers";
import {
  getGuestPlan,
  getServerGuestPlan,
  setRaceStatus,
  subscribeGuestPlan,
  type GuestRaceStatus,
} from "@/lib/guest-plan";
import { removeLocalSavedRace } from "@/lib/saved-races";
import { localePath } from "@/lib/localized-paths";
import { cn } from "@/lib/utils";

const AuthDialog = dynamic(() =>
  import("@/components/account/auth-dialog").then((m) => ({ default: m.AuthDialog })),
);

/**
 * Which promise a page of the profile makes to somebody who is not signed in.
 * Matches both internal `/account/*` paths and localized public paths
 * (`/cs/muj-plan/doporuceni`, `/cs/muj-plan/jezdci`, etc.).
 */
export function teaserForPath(pathname: string): TeaserKey {
  if (/\/(recommendations|doporuceni|odporucania|rekomendacje|empfehlungen|alerts|upozorneni|upozornenia|powiadomienia|benachrichtigungen)(?:\/|$)/.test(pathname)) {
    return "discover";
  }
  if (/\/(riders|jezdci|jazdci|zawodnicy|fahrer)(?:\/|$)/.test(pathname)) {
    return "riders";
  }
  return "plan";
}

const GUEST_PLAN_COPY: Record<
  Locale,
  {
    title: string;
    subtitle: (n: number) => string;
    nextRace: string;
    daysLeft: (n: number) => string;
    today: string;
    syncTitle: string;
    syncBody: string;
    syncCta: string;
    remove: string;
    statuses: Record<GuestRaceStatus, string>;
    months: string[];
  }
> = {
  cs: {
    title: "Můj plán",
    subtitle: (n) =>
      n === 1
        ? "1 uložený závod v tomto prohlížeči"
        : n >= 2 && n <= 4
          ? `${n} uložené závody v tomto prohlížeči`
          : `${n} uložených závodů v tomto prohlížeči`,
    nextRace: "Nejbližší závod",
    daysLeft: (n) => (n === 1 ? "za 1 den" : n >= 2 && n <= 4 ? `za ${n} dny` : `za ${n} dní`),
    today: "dnes",
    syncTitle: "Hlídat změny a synchronizovat plán",
    syncBody:
      "Závody máš zatím uložené jen v tomto zařízení. Přihlas se a zdarma ti pošleme e-mail při přesunu, zrušení nebo 3 dny před zdražením startovného.",
    syncCta: "Přihlásit a hlídat změny",
    remove: "Odebrat z plánu",
    statuses: { maybe: "Možná", going: "Jedu", registered: "Přihlášeno" },
    months: ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"],
  },
  en: {
    title: "My plan",
    subtitle: (n) => (n === 1 ? "1 saved race in this browser" : `${n} saved races in this browser`),
    nextRace: "Next race",
    daysLeft: (n) => (n === 1 ? "in 1 day" : `in ${n} days`),
    today: "today",
    syncTitle: "Watch for changes and sync your plan",
    syncBody:
      "Your races are currently stored only in this browser. Sign in to sync across devices and get free emails if a race moves, cancels, or 3 days before entry fees rise.",
    syncCta: "Sign in & watch changes",
    remove: "Remove from plan",
    statuses: { maybe: "Maybe", going: "Going", registered: "Entered" },
    months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  },
  sk: {
    title: "Môj plán",
    subtitle: (n) =>
      n === 1
        ? "1 uložený pretek v tomto prehliadači"
        : `${n} uložených pretekov v tomto prehliadači`,
    nextRace: "Najbližšie preteky",
    daysLeft: (n) => (n === 1 ? "o 1 deň" : n >= 2 && n <= 4 ? `o ${n} dni` : `o ${n} dní`),
    today: "dnes",
    syncTitle: "Strážiť zmeny a synchronizovať plán",
    syncBody:
      "Preteky máš zatiaľ uložené len v tomto zariadení. Prihlás sa a zadarmo ti pošleme e-mail pri presune, zrušení alebo 3 dni pred zdražením štartovného.",
    syncCta: "Prihlásiť a strážiť zmeny",
    remove: "Odobrať z plánu",
    statuses: { maybe: "Možno", going: "Idem", registered: "Prihlásený" },
    months: ["jan", "feb", "mar", "apr", "máj", "jún", "júl", "aug", "sep", "okt", "nov", "dec"],
  },
  pl: {
    title: "Mój plan",
    subtitle: (n) =>
      n === 1 ? "1 zapisany wyścig w tej przeglądarce" : `${n} zapisanych wyścigów w tej przeglądarce`,
    nextRace: "Najbliższy wyścig",
    daysLeft: (n) => (n === 1 ? "za 1 dzień" : `za ${n} dni`),
    today: "dziś",
    syncTitle: "Pilnuj zmian i synchronizuj plan",
    syncBody:
      "Wyścigi są na razie zapisane tylko w tej przeglądarce. Zaloguj się, aby zsynchronizować plan i dostawać powiadomienia o zmianach terminu lub wzroście wpisowego.",
    syncCta: "Zaloguj się i pilnuj zmian",
    remove: "Usuń z planu",
    statuses: { maybe: "Może", going: "Jadę", registered: "Zapisany" },
    months: ["sty", "lut", "mar", "kwi", "maj", "cze", "lip", "sie", "wrz", "paź", "lis", "gru"],
  },
  de: {
    title: "Mein Plan",
    subtitle: (n) =>
      n === 1 ? "1 gespeichertes Rennen in diesem Browser" : `${n} gespeicherte Rennen in diesem Browser`,
    nextRace: "Nächstes Rennen",
    daysLeft: (n) => (n === 1 ? "in 1 Tag" : `in ${n} Tagen`),
    today: "heute",
    syncTitle: "Änderungen verfolgen und Plan synchronisieren",
    syncBody:
      "Deine Rennen sind bisher nur in diesem Browser gespeichert. Melde dich an, um sie zu synchronisieren und kostenlose Hinweise bei Terminänderungen oder Preisanstiegen zu erhalten.",
    syncCta: "Anmelden & Änderungen verfolgen",
    remove: "Aus dem Plan entfernen",
    statuses: { maybe: "Vielleicht", going: "Bin dabei", registered: "Gemeldet" },
    months: ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"],
  },
};

const NEXT_STATUS: Record<GuestRaceStatus, GuestRaceStatus> = {
  maybe: "going",
  going: "registered",
  registered: "maybe",
};

/**
 * What a page of the profile is for, shown to somebody who has not signed in.
 * When a guest already saved races in this browser and opens "My plan", shows
 * their clean local plan first in Let's Race's native visual language.
 */
export function AccountTeaser({ locale: rawLocale, kind }: { locale: string; kind: TeaserKey }) {
  const locale = asLocale(rawLocale);
  const m = teaserMessagesFor(locale);
  const copy = m.teasers[kind];
  const [open, setOpen] = useState(false);
  const guestPlan = useSyncExternalStore(subscribeGuestPlan, getGuestPlan, getServerGuestPlan);
  const df = dateFnsLocale(locale);
  const monday = startOfWeek(new Date(), { weekStartsOn: 1 });
  const weekdays = Array.from({ length: 7 }, (_, i) => format(addDays(monday, i), "EEEEE", { locale: df }));

  if (kind === "plan" && guestPlan.length > 0) {
    const gc = GUEST_PLAN_COPY[locale];
    const todayIso = new Date().toISOString().slice(0, 10);
    const datedRaces = guestPlan.filter((r) => Boolean(r.startDate));
    const nextRace = datedRaces.find((r) => r.startDate! >= todayIso) ?? datedRaces[0] ?? null;
    const daysLeft = nextRace?.startDate
      ? Math.max(0, differenceInCalendarDays(parseISO(nextRace.startDate), parseISO(todayIso)))
      : null;
    const monthCounts = Array.from({ length: 12 }, (_, idx) =>
      datedRaces.filter((r) => Number(r.startDate!.slice(5, 7)) === idx + 1).length,
    );

    return (
      <div className="mx-auto w-full max-w-3xl py-2 sm:py-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{gc.title}</h1>
            <p className="mt-1 text-sm text-muted-foreground">{gc.subtitle(guestPlan.length)}</p>
          </div>
          <Button size="sm" onClick={() => setOpen(true)}>
            <Bell className="size-3.5" aria-hidden />
            {gc.syncCta}
          </Button>
        </div>

        {nextRace && daysLeft !== null ? (
          <div className="mt-5 flex items-center justify-between gap-4 rounded-xl border bg-card px-4 py-3.5">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                {gc.nextRace}
              </div>
              <div className="mt-0.5 truncate text-base font-semibold">
                {nextRace.slug ? (
                  <Link href={localePath(locale, `e/${nextRace.slug}`)} className="hover:underline">
                    {nextRace.name}
                  </Link>
                ) : (
                  nextRace.name
                )}
              </div>
              <div className="mt-0.5 text-xs text-muted-foreground">
                {format(parseISO(nextRace.startDate!), "EEEE d. MMMM yyyy", { locale: df })}
                {nextRace.place ? ` · ${nextRace.place}` : ""}
              </div>
            </div>
            <div className="shrink-0 rounded-lg bg-brand/10 px-3 py-1.5 text-right">
              <div className="text-sm font-semibold tabular-nums text-brand">
                {daysLeft === 0 ? gc.today : gc.daysLeft(daysLeft)}
              </div>
            </div>
          </div>
        ) : null}

        {datedRaces.length > 0 ? (
          <div className="mt-4 grid grid-cols-6 gap-1 rounded-xl border bg-card p-2 sm:grid-cols-12">
            {gc.months.map((label, idx) => {
              const count = monthCounts[idx] ?? 0;
              return (
                <div
                  key={label}
                  className={cn(
                    "rounded-md px-1 py-1.5 text-center text-xs transition-colors",
                    count > 0 ? "bg-brand/10 font-semibold text-brand" : "text-muted-foreground/70",
                  )}
                >
                  <div>{label}</div>
                  <div className="mt-0.5 tabular-nums">{count > 0 ? count : "·"}</div>
                </div>
              );
            })}
          </div>
        ) : null}

        <ul className="mt-5 divide-y divide-border/70 rounded-xl border bg-card">
          {guestPlan.map((item) => {
            const hasDate = Boolean(item.startDate);
            const day = hasDate ? format(parseISO(item.startDate!), "d", { locale: df }) : null;
            const mon = hasDate ? format(parseISO(item.startDate!), "LLL", { locale: df }) : null;
            return (
              <li key={item.eventId} className="flex items-start gap-3 px-4 py-3.5">
                <div className="flex w-10 shrink-0 flex-col items-center justify-center rounded-lg border bg-background py-1 text-center">
                  {day && mon ? (
                    <>
                      <span className="text-sm font-semibold leading-none tabular-nums">{day}</span>
                      <span className="mt-0.5 text-[10px] font-medium lowercase text-muted-foreground">{mon}</span>
                    </>
                  ) : (
                    <CalendarDays className="my-1 size-4 text-muted-foreground/60" aria-hidden />
                  )}
                </div>

                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.slug ? (
                      <Link
                        href={localePath(locale, `e/${item.slug}`)}
                        className="text-sm font-semibold text-foreground underline-offset-4 hover:underline"
                      >
                        {item.name}
                      </Link>
                    ) : (
                      <span className="text-sm font-semibold text-foreground">{item.name}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => setRaceStatus(item.eventId, NEXT_STATUS[item.status])}
                      className="rounded-md border border-border/80 bg-muted/60 px-2 py-0.5 text-[11px] font-medium text-foreground/80 transition-colors hover:bg-muted"
                    >
                      {gc.statuses[item.status]}
                    </button>
                  </div>
                  {(item.startDate || item.place) ? (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {item.startDate ? format(parseISO(item.startDate), "d. M. yyyy", { locale: df }) : ""}
                      {item.startDate && item.place ? " · " : ""}
                      {item.place ?? ""}
                    </p>
                  ) : null}
                  {item.note.trim() ? (
                    <p className="mt-1.5 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs text-foreground/90">
                      {item.note}
                    </p>
                  ) : null}
                </div>

                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={gc.remove}
                  onClick={() => removeLocalSavedRace(item.eventId)}
                  className="shrink-0 text-muted-foreground hover:text-destructive"
                >
                  <Trash2 className="size-4" />
                </Button>
              </li>
            );
          })}
        </ul>

        <div className="mt-5 flex flex-col gap-3 rounded-xl border bg-surface/60 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{gc.syncTitle}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{gc.syncBody}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Button size="sm" onClick={() => setOpen(true)}>
              {m.cta}
            </Button>
            <Button asChild size="sm" variant="ghost">
              <Link href={`/${locale}`}>{m.browse}</Link>
            </Button>
          </div>
        </div>

        {open ? (
          <AuthDialog open onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
        ) : null}
      </div>
    );
  }

  return (
    <div className="m-auto grid w-full max-w-5xl items-center gap-10 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] md:gap-16 lg:gap-24 md:pt-6 md:pb-16">
      <TeaserArt
        kind={kind}
        art={m.art}
        weekdays={weekdays}
        month={format(new Date(), "LLLL", { locale: df })}
      />

      <div className="flex flex-col items-start">
        <span className="text-xs font-semibold tracking-[0.08em] text-brand uppercase">{copy.eyebrow}</span>
        <h1 className="mt-3 text-3xl leading-tight font-semibold tracking-tight text-balance md:text-4xl">
          {copy.title}
        </h1>
        <p className="mt-4 text-base leading-relaxed text-pretty text-muted-foreground">{copy.body}</p>

        <ul className="mt-8 flex flex-col gap-3">
          {copy.points.map((point) => (
            <li key={point} className="flex items-start gap-3 text-sm">
              <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full bg-brand/10 text-brand">
                <Check className="size-3" strokeWidth={3} aria-hidden />
              </span>
              {point}
            </li>
          ))}
        </ul>

        <div className="mt-10 flex flex-wrap gap-3">
          <Button size="lg" onClick={() => setOpen(true)}>
            {m.cta}
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href={`/${locale}`}>{m.browse}</Link>
          </Button>
        </div>
      </div>

      {open ? (
        <AuthDialog open onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
      ) : null}
    </div>
  );
}
