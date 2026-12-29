export type GuestRaceStatus = "maybe" | "going" | "registered";

export type GuestPlanEntry = {
  eventId: string;
  name: string;
  slug?: string;
  startDate?: string;
  place?: string;
  status: GuestRaceStatus;
  note: string;
  savedAt: number;
};

const GUEST_PLAN_KEY = "letsrace:guest-plan-v1";
const RACE_NOTES_KEY = "letsrace:race-notes-v1";
const RACE_STATUS_KEY = "letsrace:race-status-v1";

const EMPTY_PLAN: readonly GuestPlanEntry[] = [];
let cachedPlan: readonly GuestPlanEntry[] = EMPTY_PLAN;
let cachedNotes: Record<string, string> = {};
let cachedStatuses: Record<string, GuestRaceStatus> = {};
let initialized = false;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson(key: string, value: unknown) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage quota or private mode: keep working in memory.
  }
}

function loadFromStorage(): readonly GuestPlanEntry[] {
  const map = safeReadJson<Record<string, GuestPlanEntry>>(GUEST_PLAN_KEY, {});
  const list = Object.values(map)
    .filter((e) => e && typeof e.eventId === "string" && typeof e.name === "string")
    .sort((a, b) => (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999") || a.savedAt - b.savedAt);
  return list.length ? list : EMPTY_PLAN;
}

function ensureInit() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  cachedPlan = loadFromStorage();
  cachedNotes = safeReadJson<Record<string, string>>(RACE_NOTES_KEY, {});
  cachedStatuses = safeReadJson<Record<string, GuestRaceStatus>>(RACE_STATUS_KEY, {});
}

function writePlanList(next: GuestPlanEntry[]) {
  const map: Record<string, GuestPlanEntry> = {};
  for (const item of next) map[item.eventId] = item;
  safeWriteJson(GUEST_PLAN_KEY, map);
  cachedPlan = next
    .slice()
    .sort((a, b) => (a.startDate ?? "9999").localeCompare(b.startDate ?? "9999") || a.savedAt - b.savedAt);
  initialized = true;
  emit();
}

export function getGuestPlan(): readonly GuestPlanEntry[] {
  ensureInit();
  return cachedPlan;
}

export function getServerGuestPlan(): readonly GuestPlanEntry[] {
  return EMPTY_PLAN;
}

export function subscribeGuestPlan(listener: () => void): () => void {
  ensureInit();
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function upsertGuestRace(input: {
  eventId: string;
  name: string;
  slug?: string;
  startDate?: string;
  place?: string;
  status?: GuestRaceStatus;
  note?: string;
}): GuestPlanEntry {
  ensureInit();
  const existing = cachedPlan.find((e) => e.eventId === input.eventId);
  const entry: GuestPlanEntry = {
    eventId: input.eventId,
    name: input.name || existing?.name || "",
    slug: input.slug ?? existing?.slug,
    startDate: input.startDate ?? existing?.startDate,
    place: input.place ?? existing?.place,
    status: input.status ?? existing?.status ?? "going",
    note: input.note ?? existing?.note ?? readRaceNote(input.eventId),
    savedAt: existing?.savedAt ?? Date.now(),
  };
  const rest = cachedPlan.filter((e) => e.eventId !== input.eventId);
  writePlanList([...rest, entry]);
  setRaceStatus(input.eventId, entry.status);
  if (input.note !== undefined) setRaceNote(input.eventId, input.note);
  return entry;
}

export function removeGuestRace(eventId: string) {
  ensureInit();
  if (!cachedPlan.some((e) => e.eventId === eventId)) return;
  writePlanList(cachedPlan.filter((e) => e.eventId !== eventId));
}

export function clearGuestPlan() {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(GUEST_PLAN_KEY);
    } catch { /* ignore */ }
  }
  cachedPlan = EMPTY_PLAN;
  initialized = true;
  emit();
}

/** Personal notes & status persist per race across guest and signed-in sessions in this browser. */
export function readRaceNote(eventId: string): string {
  ensureInit();
  const v = cachedNotes[eventId];
  return typeof v === "string" ? v : "";
}

export function setRaceNote(eventId: string, note: string) {
  ensureInit();
  const next = { ...cachedNotes };
  const trimmed = note.slice(0, 1000);
  if (trimmed.trim()) next[eventId] = trimmed;
  else delete next[eventId];
  cachedNotes = next;
  safeWriteJson(RACE_NOTES_KEY, next);
  if (cachedPlan.some((e) => e.eventId === eventId)) {
    writePlanList(cachedPlan.map((e) => (e.eventId === eventId ? { ...e, note: trimmed } : e)));
  } else {
    emit();
  }
}

export function readRaceStatus(eventId: string): GuestRaceStatus | null {
  ensureInit();
  const v = cachedStatuses[eventId];
  return v === "maybe" || v === "going" || v === "registered" ? v : null;
}

export function setRaceStatus(eventId: string, status: GuestRaceStatus | null) {
  ensureInit();
  const next = { ...cachedStatuses };
  if (status) next[eventId] = status;
  else delete next[eventId];
  cachedStatuses = next;
  safeWriteJson(RACE_STATUS_KEY, next);
  if (status && cachedPlan.some((e) => e.eventId === eventId)) {
    writePlanList(cachedPlan.map((e) => (e.eventId === eventId ? { ...e, status } : e)));
  } else {
    emit();
  }
}

export function __resetGuestPlanForTests() {
  cachedPlan = EMPTY_PLAN;
  cachedNotes = {};
  cachedStatuses = {};
  initialized = false;
  listeners.clear();
}
