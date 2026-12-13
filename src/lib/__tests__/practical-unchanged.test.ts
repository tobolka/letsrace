import { expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: vi.fn() }));

it("treats a re-read with the same values as unchanged, whatever the check time", async () => {
  const { practicalUnchanged } = await import("@/lib/catalog/practical-enrichment");
  const fee = (checkedAt: string, value: unknown[]) => ({ fees: { value, status: "current", sourceUrl: "https://x.de", quote: "Startgeld 20 Euro", editionYear: "2027", checkedAt } });
  expect(practicalUnchanged(fee("2026-12-01", [{ amount: 20 }]) as never, fee("2026-12-13", [{ amount: 20 }]) as never)).toBe(true);
  expect(practicalUnchanged(fee("2026-12-01", [{ amount: 20 }]) as never, fee("2026-12-13", [{ amount: 25 }]) as never)).toBe(false);
  expect(practicalUnchanged({} as never, fee("2026-12-13", [{ amount: 20 }]) as never)).toBe(false);
});
