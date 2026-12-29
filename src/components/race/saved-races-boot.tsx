"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { hasPendingSave, setSavedRacesNavigate, startSavedRaces } from "@/lib/saved-races";
import { GuestPlanNudge } from "@/components/race/guest-plan-nudge";

/**
 * Finishes an "add to plan" begun before sign-in on any page the visitor
 * returns to, and surfaces the gentle change-alert nudge for guests who saved
 * races locally in this browser.
 */
export function SavedRacesBoot() {
  const router = useRouter();
  useEffect(() => {
    setSavedRacesNavigate(router.push);
    if (hasPendingSave()) void startSavedRaces();
  }, [router]);
  return <GuestPlanNudge />;
}
