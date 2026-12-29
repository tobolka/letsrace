"use client";

import { useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek } from "date-fns";
import { Check, Trash2 } from "lucide-react";
import { TeaserArt } from "@/components/account/teasers/teaser-art";
import { Button } from "@/components/ui/button";
import { dateFnsLocale } from "@/lib/i18n/dates";
import { teaserMessagesFor, type TeaserKey } from "@/lib/i18n/teasers";
import { getGuestPlan, getServerGuestPlan, subscribeGuestPlan, type GuestRaceStatus } from "@/lib/guest-plan";
import { removeLocalSavedRace } from "@/lib/saved-races";
import { localePath } from "@/lib/localized-paths";

const AuthDialog = dynamic(() =>
  import("@/components/account/auth-dialog").then((m) => ({ default: m.AuthDialog })),
);

/** Which promise a page of the profile makes to somebody who is not signed in. */
export function teaserForPath(pathname: string): TeaserKey {
  if (/\/account\/(recommendations|alerts)/.test(pathname)) return "discover";
  if (/\/account\/riders/.test(pathname)) return "riders";
  return "plan";
}

/**
 * What a page of the profile is for, shown to somebody who has not signed in.
 *
 * The picture of the feature beside the promise, what it gets you and the one
 * button.
 */
export function AccountTeaser({ locale, kind }: { locale: string; kind: TeaserKey }) {
  const m = teaserMessagesFor(locale);
  const copy = m.teasers[kind];
  const [open, setOpen] = useState(false);
  const guestPlan = useSyncExternalStore(subscribeGuestPlan, getGuestPlan, getServerGuestPlan);
  const df = dateFnsLocale(locale);
  const monday = startOfWeek(new Date(), { weekStartsOn: 1 });
  const weekdays = Array.from({ length: 7 }, (_, i) => format(addDays(monday, i), "EEEEE", { locale: df }));

  if (kind === "plan" && guestPlan.length > 0) {
    const todayIso = new Date().toISOString().slice(0, 10);
    const nextRace = guestPlan.find((r) => (r.startDate ?? "") >= todayIso) ?? guestPlan[0]!;
    const daysLeft = nextRace.startDate
      ? Math.max(0, differenceInCalendarDays(parseISO(nextRace.startDate), parseISO(todayIso)))
      : null;
    const isCs = locale === "cs";
    const statusLabel: Record<GuestRaceStatus, string> = isCs
      ? { maybe: "Možná", going: "Jedu", registered: "Přihlášeno" }
      : { maybe: "Maybe", going: "Going", registered: "Entered" };
    const monthLabels = isCs
      ? ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"]
      : ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    const monthCounts = Array.from({ length: 12 }, (_, idx) =>
      guestPlan.filter((r) => r.startDate && Number(r.startDate.slice(5, 7)) === idx + 1).length,
    );

    return (
      <div className="mx-auto w-full max-w-3xl py-6">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {isCs ? "Můj plán" : "My plan"}
        </h1>

        {nextRace && (
          <div className="mt-5 flex items-center gap-5 rounded-2xl bg-stone-900 p-5 text-stone-100">
            {daysLeft !== null && (
              <div className="shrink-0 text-center">
                <div className="text-3xl font-bold tabular-nums text-amber-400">{daysLeft}</div>
                <div className="text-xs text-stone-300">
                  {isCs ? (daysLeft === 1 ? "den do startu" : daysLeft >= 2 && daysLeft <= 4 ? "dny do startu" : "dní do startu") : "days to go"}
                </div>
              </div>
            )}
            <div className="min-w-0">
              <div className="truncate text-lg font-semibold">
                {nextRace.slug ? (
                  <Link href={localePath(locale, `e/${nextRace.slug}`)} className="hover:underline">
                    {nextRace.name}
                  </Link>
                ) : nextRace.name}
              </div>
              <div className="mt-0.5 text-sm text-stone-300">
                {nextRace.startDate ? format(parseISO(nextRace.startDate), "PPP", { locale: df }) : ""}
                {nextRace.place ? ` · ${nextRace.place}` : ""}
              </div>
            </div>
          </div>
        )}

        <div className="mt-5 rounded-2xl border border-amber-200 bg-amber-50/80 p-5 dark:border-amber-900/50 dark:bg-amber-950/20">
          <h2 className="text-base font-semibold">
            {isCs ? "Kam ti máme psát, když se závod přesune nebo zruší?" : "Where should we email you if a race moves or is cancelled?"}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {isCs
              ? `Uložené závody (${guestPlan.length}) máš zatím jen v tomto zařízení. S účtem je uvidíš všude a hlídáme změny za tebe. Zdarma.`
              : `Your ${guestPlan.length} saved race(s) are currently stored only in this browser. Sign in to sync across devices and get free change alerts.`}
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => setOpen(true)}>
              {isCs ? "Přihlásit a hlídat změny" : "Sign in & watch changes"}
            </Button>
            <Button asChild variant="ghost">
              <Link href={`/${locale}`}>{m.browse}</Link>
            </Button>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-6 gap-1.5 sm:grid-cols-12">
          {monthLabels.map((label, idx) => (
            <div
              key={label}
              className={`rounded-lg border px-1.5 py-2 text-center text-xs ${
                monthCounts[idx]! > 0
                  ? "border-amber-300 bg-amber-50 font-semibold text-foreground dark:border-amber-800 dark:bg-amber-950/30"
                  : "border-border/60 text-muted-foreground"
              }`}
            >
              <div>{label}</div>
              <div className="mt-0.5 tabular-nums">{monthCounts[idx] || "·"}</div>
            </div>
          ))}
        </div>

        <ul className="mt-6 divide-y divide-border rounded-2xl border bg-card">
          {guestPlan.map((item) => (
            <li key={item.eventId} className="flex items-start justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {item.slug ? (
                    <Link href={localePath(locale, `e/${item.slug}`)} className="font-medium hover:underline">
                      {item.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{item.name}</span>
                  )}
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
                    {statusLabel[item.status]}
                  </span>
                </div>
                {(item.startDate || item.place) && (
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {item.startDate ? format(parseISO(item.startDate), "PPP", { locale: df }) : ""}
                    {item.place ? ` · ${item.place}` : ""}
                  </p>
                )}
                {item.note.trim() && (
                  <p className="mt-1.5 rounded-md bg-muted/60 px-2.5 py-1.5 text-xs text-foreground/90">
                    {item.note}
                  </p>
                )}
              </div>
              <button
                type="button"
                aria-label={isCs ? "Odebrat z plánu" : "Remove from plan"}
                onClick={() => removeLocalSavedRace(item.eventId)}
                className="shrink-0 rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-destructive"
              >
                <Trash2 className="size-4" />
              </button>
            </li>
          ))}
        </ul>

        {open ? (
          <AuthDialog open onClose={() => setOpen(false)} onSuccess={() => setOpen(false)} locale={locale} />
        ) : null}
      </div>
    );
  }

  return (
    // The picture on the left, the promise on the right, centred on each
    // other and in the page — a touch above true centre, where the eye puts
    // it (the extra padding underneath). On a phone the picture stacks on top.
    <div className="m-auto grid w-full max-w-5xl items-center gap-10 py-4 md:grid-cols-[minmax(0,0.9fr)_minmax(0,1fr)] md:gap-16 lg:gap-24 md:pt-6 md:pb-16">
      <TeaserArt
        kind={kind}
        art={m.art}
        weekdays={weekdays}
        month={format(new Date(), "LLLL", { locale: df })}
      />

      {/*
        Three groups, spaced as groups: eyebrow, title and body tight to each
        other; the points closer to the body than to the button; the button
        with room of its own.
      */}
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
