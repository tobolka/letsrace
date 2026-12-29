import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { apiError, serverError } from "@/lib/api/respond";
import { parseJson } from "@/lib/api/validate";
import { createServerSupabase } from "@/lib/supabase/server";
import { requireSessionUser } from "@/lib/supabase/user-server";
import { clientIp, rateLimit } from "@/lib/security";

const isoDate = z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal(""));

const bodySchema = z.object({
  eventId: z.string().uuid(),
  eventSlug: z.string().trim().min(1).max(200),
  eventName: z.string().trim().min(1).max(240),
  message: z.string().trim().max(3000).optional().default(""),
  websiteUrl: z.string().trim().max(500).optional().default(""),
  email: z.string().trim().max(320).optional().default(""),
  organiser: z
    .object({
      startDate: isoDate,
      endDate: isoDate,
      registrationOpens: isoDate,
      registrationCloses: isoDate,
      startTime: z.string().trim().max(20).optional().default(""),
      fee: z.string().trim().max(200).optional().default(""),
      routes: z.string().trim().max(500).optional().default(""),
      cancelled: z.boolean().optional().default(false),
    })
    .optional(),
});

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  if (!rateLimit(`race-report:${ip}`, 8, 60_000)) {
    return apiError(429, "Too many requests");
  }

  const parsed = await parseJson(req, bodySchema);
  if (!parsed.ok) return parsed.response;
  const d = parsed.data;

  const orgLines: string[] = [];
  if (d.organiser) {
    if (d.organiser.startDate) orgLines.push(`Datum: ${d.organiser.startDate}${d.organiser.endDate ? ` – ${d.organiser.endDate}` : ""}`);
    if (d.organiser.registrationOpens) orgLines.push(`Otevření přihlášek: ${d.organiser.registrationOpens}`);
    if (d.organiser.registrationCloses) orgLines.push(`Uzávěrka přihlášek: ${d.organiser.registrationCloses}`);
    if (d.organiser.startTime) orgLines.push(`První start: ${d.organiser.startTime}`);
    if (d.organiser.fee) orgLines.push(`Startovné: ${d.organiser.fee}`);
    if (d.organiser.routes) orgLines.push(`Tratě: ${d.organiser.routes}`);
    if (d.organiser.cancelled) orgLines.push("Závod je zrušený: ANO");
  }

  const hasContent = Boolean(d.message || d.websiteUrl || orgLines.length);
  if (!hasContent) {
    return apiError(400, "Please fill in a note or at least one correction field.");
  }

  const formattedMessage = [
    `Závod: ${d.eventName} (/cs/zavod/${d.eventSlug})`,
    d.message ? `Poznámka: ${d.message}` : null,
    d.websiteUrl ? `Web: ${d.websiteUrl}` : null,
    orgLines.length ? `Údaje od pořadatele:\n${orgLines.join("\n")}` : null,
  ]
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);

  const user = await requireSessionUser();
  const supabase = createServerSupabase();
  const contactEmail = d.email || user?.email || null;

  const { data: row, error } = await supabase
    .from("feedback_requests")
    .insert({
      kind: "bug",
      message: formattedMessage,
      email: contactEmail,
      user_id: user?.id ?? null,
      status: "pending",
    })
    .select("id")
    .single();

  if (error) return serverError("race report insert failed", error);

  await supabase.from("admin_notifications").insert({
    kind: "feedback",
    title: `Oprava závodu: ${d.eventName}`.slice(0, 120),
    body: formattedMessage.slice(0, 280),
    payload: {
      feedbackId: row.id,
      eventId: d.eventId,
      eventSlug: d.eventSlug,
      websiteUrl: d.websiteUrl || null,
      organiser: d.organiser ?? null,
      email: contactEmail,
      userId: user?.id ?? null,
    },
  });

  return NextResponse.json({ ok: true, id: row.id });
}
