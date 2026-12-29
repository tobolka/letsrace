import { withAdmin } from "@/lib/api/guards";
import { createServerSupabase } from "@/lib/supabase/server";
import { renderDraft } from "@/lib/og/studio";
import { z } from "zod";

export const GET = withAdmin(async (req) => {
  const id = z.string().uuid().safeParse(req.nextUrl.searchParams.get("id"));
  if (!id.success) return new Response(null, { status: 400 });
  const { data } = await createServerSupabase()
    .from("social_drafts")
    .select("*")
    .eq("id", id.data)
    .maybeSingle();
  if (!data || data.fingerprint.startsWith("published-")) return new Response(null, { status: 404 });
  const image = await renderDraft(data);
  image.headers.set("Cache-Control", "private, no-store");
  return image;
});
