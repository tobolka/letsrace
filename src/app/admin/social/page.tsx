import { requireAdminPage } from "@/lib/auth/require-admin-page";
import { createServerSupabase } from "@/lib/supabase/server";
import { pragueIsoDate } from "@/lib/plan-digest";
import { Studio } from "./studio";

export const dynamic = "force-dynamic";
export default async function SocialPage() {
  await requireAdminPage();
  const today = pragueIsoDate(new Date());
  const { data, error } = await createServerSupabase()
    .from("social_drafts")
    .select("*")
    .order("created_at", { ascending: false })
    .order("format")
    .limit(100);
  if (error) throw new Error("Návrhy nelze načíst.");
  return <Studio drafts={data} today={today} />;
}
