"use client";
import { useState, useTransition } from "react";
import { Check, Download, ImageIcon, RefreshCw, Smartphone, X, ArrowUpRight, Copy } from "lucide-react";
import { toast } from "sonner";
import type { SocialDraft } from "@/lib/supabase/database.types";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { socialAction } from "./actions";

const states = {
  pending: "Ke schválení",
  approved: "Schváleno",
  skipped: "Přeskočeno",
  sending: "Odesílá se",
  published: "Zveřejněno",
  check: "Ověřit na Facebooku",
};
const tabs = ["Ke schválení", "Fronta", "Historie"] as const;
const date = (v: string) =>
  new Date(v).toLocaleDateString("cs-CZ", { day: "numeric", month: "short", timeZone: "Europe/Prague" });

export function Studio({ drafts, today }: { drafts: SocialDraft[]; today: string }) {
  const [tab, setTab] = useState(0);
  const [selected, select] = useState("");
  const [pending, start] = useTransition();
  const groups = tabs.map((_, i) =>
    drafts.filter((d) => {
      if (["sending", "check"].includes(d.status)) return i === 1;
      if (d.expires_on < today) return i === 2;
      return i === (d.status === "pending" ? 0 : d.status === "approved" ? 1 : 2);
    }),
  );
  const list = groups[tab];
  const d = list.find((r) => r.id === selected) ?? list[0];
  const img = "/admin/social/graphic?id=" + d?.id;
  const items = (d?.items ?? []) as { name: string; slug: string }[];
  const active = d?.status === "pending" && d.expires_on >= today;
  const story = d?.format === "story";
  function run(form: FormData) {
    start(async () => {
      try {
        const message = await socialAction(form);
        if (message) toast.error(message);
        else toast.success(form.get("action") === "generate" ? "Výběr je aktuální." : "Uloženo");
      } catch {
        toast.error("Změnu se nepodařilo uložit. Zkontroluj připojení.");
      }
    });
  }
  return (
    <section className="mx-auto w-full max-w-6xl">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Social Studio</h1>
          <p className="mt-1 text-sm text-muted-foreground">Facebook · Let’s Race · Nové návrhy každé ráno</p>
        </div>
        <form action={run}>
          <Button disabled={pending} name="action" value="generate" variant="outline">
            <RefreshCw className={pending ? "animate-spin" : ""} />
            Doplnit návrhy
          </Button>
        </form>
      </header>
      <div className="mb-5 flex gap-4 overflow-auto border-b">
        {tabs.map((t, i) => (
          <button
            type="button"
            key={t}
            onClick={() => {
              setTab(i);
              select("");
            }}
            aria-pressed={tab === i}
            className={
              "inline-flex shrink-0 items-center gap-2 border-b-2 pb-3 text-sm font-medium " +
              (tab === i ? "border-red-600" : "border-transparent text-muted-foreground")
            }
          >
            {t}
            <span className="rounded-md bg-muted px-1.5 text-xs">{groups[i].length}</span>
          </button>
        ))}
      </div>
      {!d ? (
        <p className="py-16 text-center text-sm text-muted-foreground">
          {
            [
              "Vše je vyřízené. Další tipy se doplní z katalogu.",
              "Zatím nic nečeká na zveřejnění.",
              "Historie je zatím prázdná.",
            ][tab]
          }
        </p>
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[244px_1fr]">
          <nav className="flex gap-1 overflow-x-auto lg:flex-col" aria-label="Návrhy">
            {list.map((r) => (
              <button
                key={r.id}
                disabled={pending}
                onClick={() => select(r.id)}
                aria-pressed={r.id === d.id}
                className={
                  "flex min-w-48 shrink-0 items-start gap-3 rounded-lg p-3 text-left hover:bg-muted " +
                  (r.id === d.id ? "bg-muted" : "")
                }
              >
                {r.format === "story" ? (
                  <Smartphone className="mt-0.5 size-4 shrink-0" />
                ) : (
                  <ImageIcon className="mt-0.5 size-4 shrink-0" />
                )}
                <span className="text-sm font-medium">
                  {r.title}
                  <span className="mt-1 block text-xs font-normal text-muted-foreground">
                    {r.format === "story" ? "Story" : "Příspěvek"} · {date(r.created_at)}
                  </span>
                </span>
              </button>
            ))}
          </nav>
          <form
            action={run}
            key={d.id + d.updated_at}
            className="grid min-w-0 overflow-hidden rounded-xl border bg-card md:grid-cols-[minmax(230px,1fr)_minmax(290px,1.1fr)]"
          >
            <input type="hidden" name="id" value={d.id} />
            <input type="hidden" name="version" value={d.updated_at} />
            <div className="flex flex-col items-center justify-center gap-4 bg-muted/60 p-4 md:p-6">
              {d.fingerprint.startsWith("published-") ? (
                <a
                  className="text-sm underline"
                  href="https://www.facebook.com/photo/?fbid=122119470081551108"
                  target="_blank"
                  rel="noreferrer"
                >
                  Otevřít příspěvek na Facebooku
                </a>
              ) : (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element -- private authenticated PNG */}
                  <img
                    src={img}
                    alt={d.title}
                    className={
                      "w-full rounded-lg shadow-sm " +
                      (story ? "max-w-72 aspect-[9/16]" : "max-w-md aspect-[4/5]")
                    }
                  />
                  <a
                    className="inline-flex items-center gap-2 text-xs font-medium hover:underline"
                    href={img}
                    download={d.topic + "-" + d.format + ".png"}
                  >
                    <Download className="size-4" />
                    PNG · 1080 × {story ? 1920 : 1350}
                  </a>
                </>
              )}
            </div>
            <div className="flex min-w-0 flex-col gap-4 p-5">
              <div>
                <p className="text-xs text-muted-foreground">
                  {d.format === "feed" ? "Příspěvek" : "Story"} ·{" "}
                  {d.expires_on < today && d.status !== "published" ? "Vypršelo" : states[d.status]}
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight">{d.title}</h2>
              </div>
              <label className="text-sm font-medium">
                {story ? "Odkaz v příběhu" : "Text příspěvku"}
                <Textarea
                  name="caption"
                  readOnly={!active || story}
                  defaultValue={d.caption}
                  maxLength={2000}
                  className={"mt-2 text-sm leading-relaxed " + (story ? "min-h-16" : "min-h-56 max-h-80")}
                />
              </label>
              <div>
                <div className="mb-1 text-xs text-muted-foreground">Kontrola závodů</div>
                {items.map((i) => (
                  <a
                    key={i.slug}
                    href={"/cs/zavod/" + i.slug}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-between gap-1 py-1 text-sm hover:underline"
                  >
                    {i.name}
                    <ArrowUpRight className="size-4 shrink-0" />
                  </a>
                ))}
              </div>
              {active && (
                <p className="text-xs text-muted-foreground">
                  Po schválení se zařadí do fronty na Facebook. Denně vyjde nejvýš jeden příspěvek a jedna
                  Story. Platí do {date(d.expires_on)} včetně.
                </p>
              )}
              <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-4">
                {active && (
                  <>
                    <Button name="action" value="approve" disabled={pending}>
                      <Check />
                      Schválit
                    </Button>
                    {!story && (
                      <Button name="action" value="save" variant="outline" disabled={pending}>
                        Uložit
                      </Button>
                    )}
                    <Button name="action" value="skip" variant="ghost" disabled={pending}>
                      <X />
                      Přeskočit
                    </Button>
                  </>
                )}
                {d.status === "approved" && (
                  <Button name="action" value="cancel" disabled={pending}>
                    Vrátit k úpravě
                  </Button>
                )}
                {d.status === "skipped" && d.expires_on >= today && (
                  <Button name="action" value="restore" disabled={pending}>
                    Obnovit
                  </Button>
                )}
                {d.status === "check" && (
                  <>
                    <Button variant="outline" name="action" value="failed" disabled={pending}>
                      Ověřeno, že nevyšlo · vrátit
                    </Button>
                    <Button name="action" value="published" disabled={pending}>
                      Potvrdit zveřejnění
                    </Button>
                  </>
                )}
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label="Kopírovat text"
                  onClick={async (e) => {
                    const box = e.currentTarget.closest("form")?.querySelector("textarea");
                    await navigator.clipboard.writeText(box?.value ?? d.caption);
                    toast.success("Zkopírováno");
                  }}
                >
                  <Copy />
                </Button>
              </div>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
