import { socialDiscipline } from "@/lib/social-discipline";
import { createHash } from "node:crypto";
import { z } from "zod";
import { createServerSupabase } from "@/lib/supabase/server";
import type { SocialDraft } from "@/lib/supabase/database.types";
import { listEarlyBirdRaces, formatFeeAmount } from "@/lib/early-bird";
import { collectionWindow } from "@/lib/race-collections";
import { addDaysIso } from "@/lib/seo-race-copy";
import { racePlace } from "@/lib/race-place";

export const topics = {
  weekend: ["Kam o", "víkendu?", "Kde se o víkendu potkáme na startu?"],
  kids: [
    "Kam s dětmi",
    "na závody?",
    "Závody pro malé cyklisty. Před přihlášením zkontrolujte ročníky v propozicích.",
  ],
  road: ["Tipy na", "silnici", "Na který z těchto silničních závodů bys vyrazil s partou?"],
  mtb: ["Na start", "na biku", "Kdo už má v plánu první závod na horském kole?"],
  gravel: ["Kam na", "gravel?", "Šotolina na víkend. Který z těchto závodů bys přidal do kalendáře?"],
  fees: [
    "Brzy zdraží",
    "startovné",
    "U těchto závodů se mění cena. Přesný čas a cenu pro svoji trať ověř v registraci.",
  ],
} as const;
export type Topic = keyof typeof topics;
export const socialItems = z
  .array(
    z.object({
      slug: z.string(),
      name: z.string(),
      date: z.string(),
      place: z.string(),
      discipline: z.string().optional(),
      price: z.string().optional(),
      next: z.string().optional(),
      deadline: z.string().optional(),
    }),
  )
  .min(1)
  .max(3);
export type SocialItem = z.infer<typeof socialItems>[number];
export const localDate = (iso: string) => iso.slice(5, 10).split("-").reverse().map(Number).join(". ") + ".";
export const destination = (topic: string) =>
  topic === "fees" ? "https://letsrace.cz/cs/zavody/brzy-zdrazi/cz" : "https://letsrace.cz/cs";
export function makeCaption(topic: Topic, items: SocialItem[]) {
  return [
    topics[topic][2],
    ...items.map((r) =>
      [
        `🚲 ${localDate(r.date)} ${r.date.slice(0, 4)} · ${r.name}`,
        [r.discipline, r.place].filter(Boolean).join(" · "),
        r.deadline && `${r.price} do ${localDate(r.deadline)} ${r.deadline.slice(0, 4)}, pak ${r.next}`,
        `https://letsrace.cz/cs/zavod/${r.slug}`,
      ]
        .filter(Boolean)
        .join("\n"),
    ),
    "Sleduj Let’s Race pro další tipy na závody.",
  ].join("\n\n");
}

export async function candidates(topic: Topic, now: Date, slugs?: string[]): Promise<SocialItem[]> {
  const { today, weekendFrom, weekendTo } = collectionWindow(now);
  if (topic === "fees") {
    const rows = await listEarlyBirdRaces({ today, countryCode: "CZ", maxDays: 21, limit: 100 });
    return rows
      .filter(
        ({ event, offer }) =>
          offer.deadline > today &&
          offer.nextAmount != null &&
          offer.nextAmount > offer.currentAmount &&
          (!slugs || slugs.includes(event.slug)) &&
          event.status !== "postponed",
      )
      .map(({ event, offer }) => ({
        slug: event.slug,
        name: event.name,
        date: event.startDate,
        place: racePlace(event) || "",
        discipline: socialDiscipline(event.disciplines),
        price: formatFeeAmount(offer.currentAmount, offer.currency, "cs"),
        next: formatFeeAmount(offer.nextAmount!, offer.currency, "cs"),
        deadline: offer.deadline,
      }));
  }
  let q = createServerSupabase()
    .from("events")
    .select("slug,name,start_date,disciplines,location:locations!inner(municipality,name,country_code)")
    .eq("visibility", "public")
    .in("status", ["scheduled", "registration_open"])
    .eq("location.country_code", "CZ")
    .gte("start_date", topic === "weekend" ? weekendFrom : addDaysIso(today, 1))
    .lte("start_date", topic === "weekend" ? weekendTo : addDaysIso(today, 200));
  if (topic === "kids") q = q.contains("age_categories", ["kids"]).eq("age_confidence", "explicit");
  else if (topic !== "weekend") q = q.contains("disciplines", [topic]);
  if (slugs) q = q.in("slug", slugs);
  const { data, error } = await q.order("start_date").order("slug").limit(80);
  if (error) throw error;
  return data.map((r) => ({
    name: r.name,
    slug: r.slug,
    date: r.start_date,
    discipline: socialDiscipline(r.disciplines ?? []),
    place: r.location?.municipality || r.location?.name || "",
  }));
}

export function fingerprint(rows: SocialItem[]) {
  return createHash("sha256")
    .update(JSON.stringify(socialItems.parse(rows)))
    .digest("hex");
}

export async function fresh(d: SocialDraft) {
  const rows = socialItems.parse(d.items);
  const now = new Date();
  if (d.expires_on < collectionWindow(now).today) return false;
  const live = await candidates(
    d.topic as Topic,
    now,
    rows.map((r) => r.slug),
  );
  const ordered = rows.flatMap((row) => live.filter((r) => r.slug === row.slug));
  return ordered.length === rows.length && fingerprint(ordered) === d.fingerprint;
}

export function selectItems(rows: SocialItem[], seen: Set<string>, topic: Topic, today: string) {
  const places = new Set<string>();
  return rows
    .filter((r) => {
      if (seen.has(r.slug) || !r.place || places.has(r.place)) return false;
      if (topic !== "fees" && topic !== "weekend" && r.date < addDaysIso(today, 3)) return false;
      places.add(r.place);
      return true;
    })
    .slice(0, 3);
}

export async function prepareSocial(now = new Date()) {
  const db = createServerSupabase();
  const { today } = collectionWindow(now);
  const { data: recent, error } = await db
    .from("social_drafts")
    .select("*")
    .gte("created_at", addDaysIso(today, -28))
    .order("created_at", { ascending: false });
  if (error) throw error;
  const seen = new Set(recent.flatMap((r) => socialItems.parse(r.items).map((i) => i.slug)));
  const day = new Date(today).getUTCDay();
  const order: Topic[] = [
    ...(day >= 3 && day <= 5 ? ["weekend" as const] : []),
    "fees",
    "kids",
    "road",
    "mtb",
    "gravel",
  ];
  let created = 0;
  for (const topic of order) {
    if (
      recent.some(
        (r) =>
          r.topic === topic && (r.expires_on >= today || r.created_at.slice(0, 10) > addDaysIso(today, -6)),
      )
    )
      continue;
    const items = selectItems(await candidates(topic, now), seen, topic, today);
    if (items.length < (topic === "weekend" ? 1 : 2)) continue;
    const deadline = items.map((r) => r.deadline || r.date).sort()[0];
    const expires_on = [addDaysIso(today, 5), addDaysIso(deadline, -1)].sort()[0];
    if (expires_on < today) continue;
    const drafts = (["feed", "story"] as const).map((format) => ({
      topic,
      format,
      fingerprint: fingerprint(items),
      title: topics[topic].slice(0, 2).join(" "),
      caption: format === "feed" ? makeCaption(topic, items) : destination(topic),
      items,
      expires_on,
    }));
    const result = await db
      .from("social_drafts")
      .upsert(drafts, { onConflict: "topic,format,fingerprint", ignoreDuplicates: true })
      .select("id");
    if (result.error) throw result.error;
    created += result.data.length;
    items.forEach((item) => seen.add(item.slug));
    if (created >= 4) break;
  }
  return { created };
}
