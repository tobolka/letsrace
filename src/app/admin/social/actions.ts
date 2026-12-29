"use server";

import { revalidatePath } from "next/cache";
import { requireSessionUser } from "@/lib/supabase/user-server";
import { requireAdmin, OWNER_EMAIL } from "@/lib/auth/admin";
import { createServerSupabase } from "@/lib/supabase/server";
import { fresh, prepareSocial } from "@/lib/admin/social";
import { z } from "zod";

export async function socialAction(form: FormData) {
  await requireAdmin();
  if ((await requireSessionUser())?.email?.toLowerCase() !== OWNER_EMAIL)
    return "Návrhy může měnit jen majitel stránky.";
  const action = z
    .enum(["generate", "approve", "skip", "cancel", "save", "restore", "published", "failed"])
    .parse(form.get("action"));
  if (action === "generate") {
    await prepareSocial();
  } else {
    const id = z.string().uuid().parse(form.get("id"));
    const version = z.string().parse(form.get("version"));
    const db = createServerSupabase();
    const { data: d } = await db
      .from("social_drafts")
      .select("*")
      .eq("id", id)
      .eq("updated_at", version)
      .maybeSingle();
    if (!d) return "Návrh se změnil. Obnov stránku.";
    const from =
      action === "cancel"
        ? "approved"
        : action === "restore"
          ? "skipped"
          : action === "failed" || action === "published"
            ? "check"
            : "pending";
    if (d.status !== from) return "Tato změna už není možná.";
    const status =
      action === "approve"
        ? "approved"
        : action === "skip"
          ? "skipped"
          : action === "published"
            ? "published"
            : "pending";
    const caption =
      d.format === "feed" && ["approve", "save"].includes(action)
        ? String(form.get("caption") ?? "").trim()
        : d.caption;
    if (!caption || caption.length > 2000) return "Zadej text o délce 1 až 2 000 znaků.";
    if (action === "approve" && !(await fresh(d)))
      return "Údaje se změnily nebo termín vypršel. Tento návrh přeskoč.";
    const result = await db
      .from("social_drafts")
      .update({ status, caption, updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", from)
      .eq("updated_at", version)
      .select("id");
    if (result.error || !result.data?.length) return "Změnu se nepodařilo uložit. Obnov stránku.";
  }
  revalidatePath("/admin/social");
  return "";
}
