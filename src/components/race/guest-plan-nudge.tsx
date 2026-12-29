"use client";

import { useState, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { usePathname } from "next/navigation";
import { X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { getGuestPlan, getServerGuestPlan, subscribeGuestPlan } from "@/lib/guest-plan";
import { getSavedRaces, getServerSavedRaces, subscribeSavedRaces } from "@/lib/saved-races";
import { asLocale, type Locale } from "@/lib/i18n/messages";

const AuthDialog = dynamic(
  () => import("@/components/account/auth-dialog").then((m) => ({ default: m.AuthDialog })),
  { ssr: false },
);

const COPY: Record<Locale, { text: (n: number) => string; cta: string; reason: string; dismiss: string }> = {
  cs: {
    text: (n) =>
      n === 1
        ? "Máš uložený 1 závod. Chceš zdarma e-mail, když se přesune nebo zruší?"
        : n >= 2 && n <= 4
          ? `Máš uložené ${n} závody. Chceš zdarma e-mail, když se některý přesune nebo zruší?`
          : `Máš uložených ${n} závodů. Chceš zdarma e-mail, když se některý přesune nebo zruší?`,
    cta: "Hlídat změny",
    reason: "Přihlas se a tvé uložené závody se synchronizují na všechna zařízení. Když se závod přesune nebo zruší, pošleme ti e-mail.",
    dismiss: "Zavřít",
  },
  sk: {
    text: (n) =>
      n === 1
        ? "Máš uložený 1 pretek. Chceš zadarmo e-mail, keď sa presunie alebo zruší?"
        : `Máš uložených ${n} pretekov. Chceš zadarmo e-mail, keď sa niektorý presunie alebo zruší?`,
    cta: "Strážiť zmeny",
    reason: "Prihlás sa a tvoje uložené preteky sa zosynchronizujú na všetky zariadenia. Pri presune alebo zrušení ti pošleme e-mail.",
    dismiss: "Zavrieť",
  },
  pl: {
    text: (n) =>
      n === 1
        ? "Masz zapisany 1 wyścig. Chcesz darmowy e-mail, gdy zmieni się termin lub zostanie odwołany?"
        : `Masz zapisane ${n} wyścigi. Chcesz darmowy e-mail, gdy któryś zmieni termin lub zostanie odwołany?`,
    cta: "Pilnuj zmian",
    reason: "Zaloguj się, aby zsynchronizować zapisane wyścigi między urządzeniami i dostawać powiadomienia o zmianach terminu.",
    dismiss: "Zamknij",
  },
  de: {
    text: (n) =>
      n === 1
        ? "Du hast 1 Rennen gespeichert. Kostenlose E-Mail bei Verschiebung oder Absage?"
        : `Du hast ${n} Rennen gespeichert. Kostenlose E-Mail bei Verschiebung oder Absage?`,
    cta: "Änderungen verfolgen",
    reason: "Melde dich an, um deine gespeicherten Rennen geräteübergreifend zu synchronisieren und bei Terminänderungen informiert zu werden.",
    dismiss: "Schließen",
  },
  en: {
    text: (n) =>
      n === 1
        ? "You have 1 saved race. Want a free email if it moves or is cancelled?"
        : `You have ${n} saved races. Want a free email if one moves or is cancelled?`,
    cta: "Watch for changes",
    reason: "Sign in to sync your saved races across devices and get a free email if a race moves or is cancelled.",
    dismiss: "Dismiss",
  },
};

export function GuestPlanNudge() {
  const pathname = usePathname() || "/cs";
  const locale = asLocale(pathname.split("/")[1] || "cs");
  const { authed } = useSyncExternalStore(subscribeSavedRaces, getSavedRaces, getServerSavedRaces);
  const guestPlan = useSyncExternalStore(subscribeGuestPlan, getGuestPlan, getServerGuestPlan);
  const [dismissed, setDismissed] = useState(false);
  const [authOpen, setAuthOpen] = useState(false);

  // Don't show on /account / /muj-plan where the full inline card is already displayed.
  const onPlanPage = /\/(?:account|muj-plan|my-plan|moj-plan|mein-plan)(?:\/|$)/.test(pathname);
  if (authed !== false || guestPlan.length === 0 || dismissed || onPlanPage) {
    return authOpen ? (
      <AuthDialog open locale={locale} reason={COPY[locale].reason} onClose={() => setAuthOpen(false)} onSuccess={() => setAuthOpen(false)} />
    ) : null;
  }

  const c = COPY[locale];

  return (
    <>
      <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
        <div className="pointer-events-auto flex max-w-2xl items-center gap-3 rounded-2xl bg-stone-900 px-4 py-2.5 text-sm text-stone-100 shadow-lg ring-1 ring-white/10">
          <span className="leading-snug">{c.text(guestPlan.length)}</span>
          <button
            type="button"
            onClick={() => setAuthOpen(true)}
            className="shrink-0 rounded-lg bg-amber-400 px-3 py-1.5 text-xs font-semibold text-stone-950 transition-colors hover:bg-amber-300"
          >
            {c.cta}
          </button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label={c.dismiss}
            onClick={() => setDismissed(true)}
            className="shrink-0 text-stone-400 hover:bg-white/10 hover:text-white"
          >
            <X className="size-4" />
          </Button>
        </div>
      </div>
      {authOpen ? (
        <AuthDialog open locale={locale} reason={c.reason} onClose={() => setAuthOpen(false)} onSuccess={() => setAuthOpen(false)} />
      ) : null}
    </>
  );
}
