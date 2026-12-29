import { NextResponse } from "next/server";
import { withCron } from "@/lib/api/guards";
import { runRaceAlerts } from "@/lib/race-alerts-run";
import { runEarlyBirdFeeMails, runPlanChangeMails } from "@/lib/plan-mail-run";

export const maxDuration = 60;

export const GET = withCron(async () => {
  const [nearby, plan, earlyBird] = await Promise.all([
    runRaceAlerts(),
    runPlanChangeMails(),
    runEarlyBirdFeeMails(),
  ]);
  return NextResponse.json({ ok: true, nearby, plan, earlyBird });
});

export const POST = GET;
