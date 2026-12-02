import { beforeEach, expect, it, vi } from "vitest";
import { disciplineLeaves, HUB_DISCIPLINES, listCountryTallies, listQualifyingHubs } from "@/lib/discipline-hubs";

const { from, rpc, hasServiceRole } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), hasServiceRole: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: () => ({ from, rpc }), hasServiceRole }));
vi.mock("next/cache", () => ({ unstable_cache: (load: unknown) => load }));

const aggregates = [
  { country_code: "CZ", family: "road", races: 8 },
  { country_code: "SK", family: null, races: 1 },
  { country_code: "CZ", family: "mtb", races: 8 },
  { country_code: "CZ", family: null, races: 1 },
];

const countryTallies = [
  { countryCode: "CZ", races: 17, families: { road: 8, mtb: 8 } },
  { countryCode: "SK", races: 1, families: {} },
];

const hubTallies = [
  { countryCode: "CZ", discipline: "road", races: 8 },
  { countryCode: "CZ", discipline: "mtb", races: 8 },
];

function fromEvents() {
  const race = (country_code: string, disciplines: string[] | null) => ({ locations: { country_code }, disciplines });
  const races = [
    ...Array.from({ length: 8 }, () => race("CZ", ["road_race"])),
    race("SK", null),
    ...Array.from({ length: 8 }, () => race("CZ", ["road", "xco"])),
    race("CZ", ["other"]),
  ];
  const query = { select: vi.fn(), eq: vi.fn(), is: vi.fn(), neq: vi.fn(), gte: vi.fn(), in: vi.fn(), order: vi.fn() };
  Object.values(query).forEach((fn) => fn.mockReturnValue(query));
  const range = vi.fn().mockResolvedValue({ data: races, error: null });
  from.mockReturnValue(Object.assign(query, { range }));
  return range;
}

beforeEach(() => {
  vi.resetAllMocks();
  hasServiceRole.mockReturnValue(true);
});

it("uses a single grouped read with the existing family order and keeps unmatched races in the total", async () => {
  rpc.mockResolvedValue({ data: aggregates, error: null });
  expect(await listCountryTallies(["CZ", "SK"])).toEqual(countryTallies);
  expect(rpc).toHaveBeenCalledTimes(1);
  expect(rpc).toHaveBeenCalledWith("public_country_discipline_tallies", {
    p_today: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
    p_countries: expect.arrayContaining(["CZ", "SK"]),
    p_families: HUB_DISCIPLINES.map((family) => ({ family, disciplines: disciplineLeaves(family) })),
  });
  expect(await listQualifyingHubs(["CZ", "SK"])).toEqual(hubTallies);
  expect(from).not.toHaveBeenCalled();
});

it("keeps the previous counts and qualifying hubs during a staged rollout", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "PGRST202" } });
  const range = fromEvents();
  expect(await listCountryTallies(["CZ", "SK"])).toEqual(countryTallies);
  expect(await listQualifyingHubs(["CZ", "SK"])).toEqual(hubTallies);
  expect(range.mock.calls).toEqual([[0, 999], [0, 999]]);
});

it("reads from the anonymous catalogue without calling the service-only function", async () => {
  hasServiceRole.mockReturnValue(false);
  fromEvents();
  expect(await listCountryTallies(["CZ", "SK"])).toEqual(countryTallies);
  expect(rpc).not.toHaveBeenCalled();
});

it("keeps RPC failures from triggering an expensive scan", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "57014", message: "cancelled by database" } });
  await expect(listCountryTallies(["CZ"])).rejects.toThrow("cancelled by database");
  expect(from).not.toHaveBeenCalled();
});
