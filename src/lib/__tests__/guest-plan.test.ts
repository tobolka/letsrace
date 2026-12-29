import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetGuestPlanForTests,
  clearGuestPlan,
  getGuestPlan,
  readRaceNote,
  readRaceStatus,
  removeGuestRace,
  setRaceNote,
  setRaceStatus,
  upsertGuestRace,
} from "@/lib/guest-plan";

const store = new Map<string, string>();
const mockStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
  removeItem: (k: string) => void store.delete(k),
};

vi.stubGlobal("window", { localStorage: mockStorage });
vi.stubGlobal("localStorage", mockStorage);

describe("guest-plan localStorage store", () => {
  beforeEach(() => {
    store.clear();
    __resetGuestPlanForTests();
  });

  it("saves, updates status and notes, sorts by date, and removes entries", () => {
    upsertGuestRace({ eventId: "e2", name: "Later", startDate: "2027-06-10", status: "maybe" });
    upsertGuestRace({ eventId: "e1", name: "Sooner", startDate: "2027-05-01", status: "going" });

    expect(getGuestPlan().map((e) => e.eventId)).toEqual(["e1", "e2"]);
    setRaceStatus("e1", "registered");
    setRaceNote("e1", "Hotel u startu, odjezd 7:00");

    expect(readRaceStatus("e1")).toBe("registered");
    expect(readRaceNote("e1")).toBe("Hotel u startu, odjezd 7:00");
    expect(getGuestPlan()[0]).toMatchObject({ eventId: "e1", status: "registered", note: "Hotel u startu, odjezd 7:00" });

    removeGuestRace("e2");
    expect(getGuestPlan()).toHaveLength(1);

    clearGuestPlan();
    expect(getGuestPlan()).toHaveLength(0);
    // Personal notes survive guest-plan clearing after sign-in migration
    expect(readRaceNote("e1")).toBe("Hotel u startu, odjezd 7:00");
  });
});
