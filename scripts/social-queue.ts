import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { createServerSupabase } from "../src/lib/supabase/server";
import { fresh, destination } from "../src/lib/admin/social";
import { pragueIsoDate } from "../src/lib/plan-digest";
import { renderDraft } from "../src/lib/og/studio";

async function queue() {
  const [command, id, version, photo] = process.argv.slice(2);
  const db = createServerSupabase();
  const now = new Date();
  const today = pragueIsoDate(now);
  const stamp = now.toISOString();
  if (command === "done" || command === "check") {
    const status = command === "done" ? "published" : "check";
    const remote_id = photo && command === "done" ? z.string().regex(/^\d+$/).parse(photo) : null;
    const { data } = await db
      .from("social_drafts")
      .update({ status, updated_at: stamp, remote_id })
      .eq("id", z.string().uuid().parse(id))
      .eq("updated_at", z.string().min(1).parse(version))
      .eq("status", "sending")
      .select("id,status")
      .single()
      .throwOnError();
    return data;
  }
  if (command !== "next" && command !== "claim") throw Error("Expected next, claim, done or check");
  await db
    .from("social_drafts")
    .update({ status: "check", updated_at: stamp })
    .eq("status", "sending")
    .lt("updated_at", new Date(+now - 3600000).toISOString())
    .throwOnError();
  const { data } = await db
    .from("social_drafts")
    .select("*")
    .in("status", ["sending", "check", "published", "approved"])
    .order("updated_at")
    .order("id")
    .throwOnError();
  const available = ["feed", "story"].flatMap((format) => {
    const rows = data.filter((d) => d.format === format);
    if (
      rows.some(
        (d) =>
          d.status === "sending" ||
          d.status === "check" ||
          (d.status === "published" && pragueIsoDate(new Date(d.updated_at)) === today),
      )
    )
      return [];
    return rows.filter((d) => d.status === "approved" && d.expires_on >= today).slice(0, 1);
  });
  if (command === "next")
    return {
      available: available.map(({ id, format }) => ({ id, format })),
      check: data.filter((d) => d.status === "check").map((d) => d.id),
    };
  const d = available.find((r) => r.id === id);
  if (!d) throw Error("Unavailable");
  const claim = async (status: "sending" | "skipped") =>
    db
      .from("social_drafts")
      .update({ status, updated_at: stamp })
      .eq("id", d.id)
      .eq("status", "approved")
      .eq("updated_at", d.updated_at)
      .select("updated_at")
      .single()
      .throwOnError();
  if (!(await fresh(d)) || (d.format === "story" && d.caption !== destination(d.topic))) {
    await claim("skipped");
    throw Error("Draft outdated, skipped");
  }
  const png = Buffer.from(await (await renderDraft(d)).arrayBuffer());
  if (png.toString("hex", 0, 8) !== "89504e470d0a1a0a") throw Error("Invalid PNG");
  const file = join(await mkdtemp(join(tmpdir(), "letsrace-")), d.format + ".png");
  await writeFile(file, png, { mode: 0o600 });
  const result = await claim("sending");
  return { id, version: result.data.updated_at, file, format: d.format, caption: d.caption };
}
queue()
  .then((result) => console.log(JSON.stringify(result)))
  .catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
