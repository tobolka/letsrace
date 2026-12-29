"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Locale } from "@/lib/i18n/messages";

const COPY: Record<
  Locale,
  {
    trigger: string;
    title: string;
    noteLabel: string;
    notePlaceholder: string;
    webLabel: string;
    organiserSummary: string;
    startDate: string;
    endDate: string;
    regOpens: string;
    regCloses: string;
    startTime: string;
    fee: string;
    routes: string;
    routesPlaceholder: string;
    cancelled: string;
    emailLabel: string;
    submit: string;
    sending: string;
    sent: string;
    failed: string;
  }
> = {
  cs: {
    trigger: "Něco nesedí? Napiš nám",
    title: "Něco nesedí? Napiš nám",
    noteLabel: "Co nesedí nebo chybí?",
    notePlaceholder: "Např. jiný termín, odkaz na nové propozice, špatné místo startu…",
    webLabel: "Odkaz na web závodu (nepovinné)",
    organiserSummary: "Pořádáš tenhle závod? Doplň správné údaje",
    startDate: "První den",
    endDate: "Poslední den (pokud je jich víc)",
    regOpens: "Otevření přihlášek",
    regCloses: "Uzávěrka přihlášek",
    startTime: "První start",
    fee: "Startovné",
    routes: "Tratě",
    routesPlaceholder: "Např. 50 km / 1100 m, 25 km / 450 m",
    cancelled: "Závod je zrušený",
    emailLabel: "Tvůj e-mail, kdybychom se potřebovali na něco zeptat (nepovinné)",
    submit: "Odeslat",
    sending: "Odesílám…",
    sent: "Díky! Údaje jsme přijali ke kontrole.",
    failed: "Odeslání se nepovedlo. Zkus to prosím znovu.",
  },
  sk: {
    trigger: "Niečo nesedí? Napíš nám",
    title: "Niečo nesedí? Napíš nám",
    noteLabel: "Čo nesedí alebo chýba?",
    notePlaceholder: "Napr. iný termín, odkaz na propozície, zlé miesto štartu…",
    webLabel: "Odkaz na web pretekov (nepovinné)",
    organiserSummary: "Organizuješ tieto preteky? Doplň správne údaje",
    startDate: "Prvý deň",
    endDate: "Posledný deň (ak je ich viac)",
    regOpens: "Otvorenie prihlášok",
    regCloses: "Uzávierka prihlášok",
    startTime: "Prvý štart",
    fee: "Štartovné",
    routes: "Trate",
    routesPlaceholder: "Napr. 50 km / 1100 m, 25 km / 450 m",
    cancelled: "Preteky sú zrušené",
    emailLabel: "Tvoj e-mail pre prípadný dotaz (nepovinné)",
    submit: "Odoslať",
    sending: "Odosielam…",
    sent: "Vďaka! Údaje sme prijali na kontrolu.",
    failed: "Odoslanie zlyhalo. Skús to prosím znova.",
  },
  pl: {
    trigger: "Coś się nie zgadza? Napisz do nas",
    title: "Coś się nie zgadza? Napisz do nas",
    noteLabel: "Co się nie zgadza lub czego brakuje?",
    notePlaceholder: "Np. inna data, link do regulaminu, błędne miejsce startu…",
    webLabel: "Link do strony wyścigu (opcjonalnie)",
    organiserSummary: "Organizujesz ten wyścig? Uzupełnij dane",
    startDate: "Pierwszy dzień",
    endDate: "Ostatni dzień (jeśli wielodniowy)",
    regOpens: "Otwarcie zapisów",
    regCloses: "Zamknięcie zapisów",
    startTime: "Pierwszy start",
    fee: "Opłata startowa",
    routes: "Trasy",
    routesPlaceholder: "Np. 50 km / 1100 m, 25 km / 450 m",
    cancelled: "Wyścig jest odwołany",
    emailLabel: "Twój e-mail, gdybyśmy potrzebowali dopytać (opcjonalnie)",
    submit: "Wyślij",
    sending: "Wysyłanie…",
    sent: "Dzięki! Zgłoszenie trafiło do weryfikacji.",
    failed: "Nie udało się wysłać. Spróbuj ponownie.",
  },
  de: {
    trigger: "Stimmt etwas nicht? Schreib uns",
    title: "Stimmt etwas nicht? Schreib uns",
    noteLabel: "Was stimmt nicht oder fehlt?",
    notePlaceholder: "Z. B. geänderter Termin, Link zur Ausschreibung, falscher Startort…",
    webLabel: "Website des Rennens (optional)",
    organiserSummary: "Veranstaltest du dieses Rennen? Daten ergänzen",
    startDate: "Erster Tag",
    endDate: "Letzter Tag (bei Etappenrennen)",
    regOpens: "Anmeldestart",
    regCloses: "Meldeschluss",
    startTime: "Erster Start",
    fee: "Startgeld",
    routes: "Strecken",
    routesPlaceholder: "Z. B. 50 km / 1100 hm, 25 km / 450 hm",
    cancelled: "Rennen ist abgesagt",
    emailLabel: "Deine E-Mail für Rückfragen (optional)",
    submit: "Absenden",
    sending: "Wird gesendet…",
    sent: "Danke! Wir prüfen die Angaben.",
    failed: "Senden fehlgeschlagen. Bitte erneut versuchen.",
  },
  en: {
    trigger: "Something off? Let us know",
    title: "Something off? Let us know",
    noteLabel: "What is wrong or missing?",
    notePlaceholder: "E.g. changed date, updated race guide link, wrong start town…",
    webLabel: "Race website URL (optional)",
    organiserSummary: "Organising this race? Fill in the correct details",
    startDate: "First day",
    endDate: "Last day (if multi-day)",
    regOpens: "Registration opens",
    regCloses: "Registration closes",
    startTime: "First start",
    fee: "Entry fee",
    routes: "Routes",
    routesPlaceholder: "E.g. 50 km / 1100 m, 25 km / 450 m",
    cancelled: "Race is cancelled",
    emailLabel: "Your email in case we need to ask (optional)",
    submit: "Send",
    sending: "Sending…",
    sent: "Thanks! Your report is queued for review.",
    failed: "Could not send. Please try again.",
  },
};

export function RaceReportDialog({
  eventId,
  eventSlug,
  eventName,
  startDate: initialStartDate,
  endDate: initialEndDate,
  websiteUrl: initialWebsiteUrl,
  locale,
}: {
  eventId: string;
  eventSlug: string;
  eventName: string;
  startDate: string;
  endDate?: string | null;
  websiteUrl?: string | null;
  locale: Locale;
}) {
  const c = COPY[locale] ?? COPY.en;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [websiteUrl, setWebsiteUrl] = useState(initialWebsiteUrl ?? "");
  const [startDate, setStartDate] = useState(initialStartDate);
  const [endDate, setEndDate] = useState(initialEndDate ?? "");
  const [regOpens, setRegOpens] = useState("");
  const [regCloses, setRegCloses] = useState("");
  const [startTime, setStartTime] = useState("");
  const [fee, setFee] = useState("");
  const [routes, setRoutes] = useState("");
  const [cancelled, setCancelled] = useState(false);
  const [email, setEmail] = useState("");

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const changedDate = startDate !== initialStartDate || (endDate && endDate !== (initialEndDate ?? ""));
      const hasOrg = Boolean(changedDate || regOpens || regCloses || startTime || fee || routes || cancelled);
      const res = await fetch("/api/race-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          eventId,
          eventSlug,
          eventName,
          message,
          websiteUrl: websiteUrl !== (initialWebsiteUrl ?? "") ? websiteUrl : "",
          email,
          ...(hasOrg
            ? {
                organiser: {
                  ...(changedDate ? { startDate, endDate } : {}),
                  ...(regOpens ? { registrationOpens: regOpens } : {}),
                  ...(regCloses ? { registrationCloses: regCloses } : {}),
                  ...(startTime ? { startTime } : {}),
                  ...(fee ? { fee } : {}),
                  ...(routes ? { routes } : {}),
                  ...(cancelled ? { cancelled: true } : {}),
                },
              }
            : {}),
        }),
      });
      if (!res.ok) {
        toast.error(c.failed);
        return;
      }
      toast.success(c.sent);
      setMessage("");
      setOpen(false);
    } catch {
      toast.error(c.failed);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-3 text-xs font-medium text-muted-foreground underline underline-offset-4 hover:text-foreground"
      >
        {c.trigger}
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto overscroll-contain sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{c.title}</DialogTitle>
          </DialogHeader>
          <form onSubmit={onSubmit}>
            <FieldGroup className="gap-4">
              <Field>
                <FieldLabel htmlFor="race-report-note">{c.noteLabel}</FieldLabel>
                <Textarea
                  id="race-report-note"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder={c.notePlaceholder}
                  rows={3}
                  maxLength={3000}
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="race-report-web">{c.webLabel}</FieldLabel>
                <Input id="race-report-web" type="url" value={websiteUrl} onChange={(e) => setWebsiteUrl(e.target.value)} placeholder="https://" />
              </Field>

              <details className="rounded-lg border border-border/80 bg-surface/50 p-3">
                <summary className="cursor-pointer text-sm font-medium select-none">{c.organiserSummary}</summary>
                <FieldGroup className="mt-3 gap-3">
                  <div className="grid gap-3 min-[440px]:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="race-report-start" className="text-xs text-muted-foreground">{c.startDate}</FieldLabel>
                      <Input id="race-report-start" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="race-report-end" className="text-xs text-muted-foreground">{c.endDate}</FieldLabel>
                      <Input id="race-report-end" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
                    </Field>
                  </div>
                  <div className="grid gap-3 min-[440px]:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="race-report-reg-open" className="text-xs text-muted-foreground">{c.regOpens}</FieldLabel>
                      <Input id="race-report-reg-open" type="date" value={regOpens} onChange={(e) => setRegOpens(e.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="race-report-reg-close" className="text-xs text-muted-foreground">{c.regCloses}</FieldLabel>
                      <Input id="race-report-reg-close" type="date" value={regCloses} onChange={(e) => setRegCloses(e.target.value)} />
                    </Field>
                  </div>
                  <div className="grid gap-3 min-[440px]:grid-cols-2">
                    <Field>
                      <FieldLabel htmlFor="race-report-time" className="text-xs text-muted-foreground">{c.startTime}</FieldLabel>
                      <Input id="race-report-time" type="time" value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                    </Field>
                    <Field>
                      <FieldLabel htmlFor="race-report-fee" className="text-xs text-muted-foreground">{c.fee}</FieldLabel>
                      <Input id="race-report-fee" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="500 Kč" />
                    </Field>
                  </div>
                  <Field>
                    <FieldLabel htmlFor="race-report-routes" className="text-xs text-muted-foreground">{c.routes}</FieldLabel>
                    <Input id="race-report-routes" value={routes} onChange={(e) => setRoutes(e.target.value)} placeholder={c.routesPlaceholder} />
                  </Field>
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox checked={cancelled} onCheckedChange={(v) => setCancelled(v === true)} />
                    <span>{c.cancelled}</span>
                  </label>
                </FieldGroup>
              </details>

              <Field>
                <FieldLabel htmlFor="race-report-email">{c.emailLabel}</FieldLabel>
                <Input id="race-report-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" />
              </Field>

              <DialogFooter>
                <Button type="submit" disabled={busy} aria-busy={busy}>
                  {busy ? c.sending : c.submit}
                </Button>
              </DialogFooter>
            </FieldGroup>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
