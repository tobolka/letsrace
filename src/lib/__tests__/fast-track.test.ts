import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const mocks = vi.hoisted(() => ({
  eventRows: [] as Record<string, unknown>[],
  probeRows: [] as { event_id: string; probe: string; outcome: string; last_attempt_at: string; attempts: number }[],
  eventSourcesByEvent: new Map<string, { source_url: string }[]>(),
  eventOverridesByEvent: new Map<string, { locked_fields: string[] | null }>(),
  eventUpdates: [] as { id: string; payload: Record<string, unknown> }[],
  factInserts: [] as Record<string, unknown>[],
  probeUpserts: [] as Record<string, unknown>[],
  probeDeletes: [] as string[],
  readDocument: vi.fn(),
  siteDocuments: vi.fn(),
  webSearchAvailable: vi.fn(() => true),
  runWebSearch: vi.fn(),
  fetchBot: vi.fn(),
  savePracticalDetails: vi.fn(),
}));

vi.mock("@/lib/catalog/regulation-ages", async (orig) => {
  const actual = await orig<typeof import("@/lib/catalog/regulation-ages")>();
  return {
    ...actual,
    readDocument: mocks.readDocument,
  };
});

vi.mock("@/lib/catalog/site-documents", async (orig) => {
  const actual = await orig<typeof import("@/lib/catalog/site-documents")>();
  return {
    ...actual,
    siteDocuments: mocks.siteDocuments,
  };
});

vi.mock("@/lib/catalog/web-search", () => ({
  webSearchAvailable: mocks.webSearchAvailable,
  runWebSearch: mocks.runWebSearch,
}));

vi.mock("@/lib/http/fetch", () => ({
  fetchBot: mocks.fetchBot,
}));

vi.mock("@/lib/catalog/practical-enrichment", async (orig) => {
  const actual = await orig<typeof import("@/lib/catalog/practical-enrichment")>();
  return {
    ...actual,
    savePracticalDetails: mocks.savePracticalDetails,
  };
});

import {
  completeRaceFastTrack,
  FAST_TRACK_PROBE,
  runFastTrack,
  selectFastTrackRaces,
  type FastTrackRace,
} from "@/lib/pipeline2/fast-track";
import { parseFastTrackArgs } from "../../../scripts/fast-track-new-races";

function createMockDb(): SupabaseClient {
  const from = (table: string) => {
    if (table === "events") {
      const filters: {
        inIds?: string[];
      } = {};
      const selectChain = {
        eq: () => selectChain,
        is: () => selectChain,
        neq: () => selectChain,
        gte: () => selectChain,
        or: () => selectChain,
        in: (_col: string, ids: string[]) => {
          filters.inIds = ids;
          return selectChain;
        },
        order: () => selectChain,
        range: async (fromIdx: number, toIdx: number) => {
          const base = filters.inIds
            ? mocks.eventRows.filter((r) => filters.inIds!.includes(String(r.id)))
            : mocks.eventRows;
          return { data: base.slice(fromIdx, toIdx + 1), error: null };
        },
        maybeSingle: async () => {
          const id = filters.inIds?.[0];
          const found = id ? mocks.eventRows.find((r) => r.id === id) : mocks.eventRows[0];
          return { data: found ? { public_revision: found.public_revision } : null, error: null };
        },
      };
      return {
        select: () => ({
          ...selectChain,
          eq: (col: string, val: string) => {
            if (col === "id") filters.inIds = [val];
            return selectChain;
          },
        }),
        update: (payload: Record<string, unknown>) => ({
          eq: async (_col: string, id: string) => {
            mocks.eventUpdates.push({ id, payload });
            const target = mocks.eventRows.find((r) => r.id === id);
            if (target) {
              Object.assign(target, payload, { public_revision: `rev-updated-${mocks.eventUpdates.length}` });
            }
            return { error: null };
          },
        }),
      };
    }

    if (table === "catalog_probes") {
      let eqEventId: string | undefined;
      const probeChain = {
        eq: (col: string, val: string) => {
          if (col === "event_id") eqEventId = val;
          return probeChain;
        },
        order: () => probeChain,
        range: async (fromIdx: number, toIdx: number) => ({
          data: mocks.probeRows.filter((p) => p.probe === FAST_TRACK_PROBE).slice(fromIdx, toIdx + 1),
          error: null,
        }),
        maybeSingle: async () => ({
          data: mocks.probeRows.find((p) => p.event_id === eqEventId && p.probe === FAST_TRACK_PROBE) ?? null,
          error: null,
        }),
      };
      return {
        select: () => probeChain,
        upsert: async (row: Record<string, unknown>) => {
          mocks.probeUpserts.push(row);
          return { error: null };
        },
        delete: () => ({
          eq: (col1: string, val1: string) => ({
            eq: async (_col2: string, _val2: string) => {
              if (col1 === "event_id") mocks.probeDeletes.push(val1);
              return { error: null };
            },
          }),
        }),
      };
    }

    if (table === "event_sources") {
      return {
        select: () => ({
          eq: async (_col: string, eventId: string) => ({
            data: mocks.eventSourcesByEvent.get(eventId) ?? [],
            error: null,
          }),
        }),
      };
    }

    if (table === "event_overrides") {
      return {
        select: () => ({
          eq: async (_col: string, eventId: string) => ({
            data: mocks.eventOverridesByEvent.get(eventId) ?? null,
            error: null,
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      };
    }

    if (table === "event_facts") {
      return {
        insert: async (rows: Record<string, unknown>[]) => {
          mocks.factInserts.push(...(Array.isArray(rows) ? rows : [rows]));
          return { error: null };
        },
      };
    }

    throw new Error(`Unexpected table: ${table}`);
  };

  return { from } as unknown as SupabaseClient;
}

function makeRawEvent(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: "race-1",
    name: "Okolo Brna",
    start_date: "2027-06-20",
    end_date: null,
    created_at: "2026-12-09T10:00:00Z",
    visibility: "public",
    merged_into_id: null,
    event_type: "race",
    status: "scheduled",
    disciplines: ["road"],
    public_revision: "rev-1",
    practical_details: {},
    website_url: null,
    registration_url: null,
    regulations_url: null,
    results_url: null,
    overrides: null,
    location: { venue: null, country_code: "CZ", municipality: "Brno" },
    ...overrides,
  };
}

function makeFastTrackRace(overrides: Partial<FastTrackRace> = {}): FastTrackRace {
  return {
    id: "race-1",
    name: "Okolo Brna",
    start_date: "2027-06-20",
    end_date: null,
    created_at: "2026-12-09T10:00:00Z",
    disciplines: ["road"],
    public_revision: "rev-1",
    practical_details: {},
    website_url: null,
    registration_url: null,
    regulations_url: null,
    results_url: null,
    location: { venue: null, country_code: "CZ", municipality: "Brno" },
    lockedFields: [],
    ...overrides,
  };
}

describe("fast-track new-race completion engine", () => {
  beforeEach(() => {
    mocks.eventRows = [];
    mocks.probeRows = [];
    mocks.eventSourcesByEvent.clear();
    mocks.eventOverridesByEvent.clear();
    mocks.eventUpdates = [];
    mocks.factInserts = [];
    mocks.probeUpserts = [];
    mocks.probeDeletes = [];
    mocks.readDocument.mockReset();
    mocks.siteDocuments.mockReset();
    mocks.siteDocuments.mockResolvedValue([]);
    mocks.webSearchAvailable.mockReset();
    mocks.webSearchAvailable.mockReturnValue(true);
    mocks.runWebSearch.mockReset();
    mocks.runWebSearch.mockResolvedValue({ provider: "searxng", hits: [] });
    mocks.fetchBot.mockReset();
    mocks.savePracticalDetails.mockReset();
    mocks.savePracticalDetails.mockImplementation(async (_id, _rev, details) => ({
      status: "saved",
      changed: Object.keys(details),
      skipped: [],
    }));
  });

  describe("selectFastTrackRaces", () => {
    const now = Date.parse("2026-12-09T20:00:00Z");

    it("excludes rides, cancelled, hidden, merged, past, and already-complete races", async () => {
      mocks.eventRows = [
        makeRawEvent({ id: "eligible-null-type", event_type: null }),
        makeRawEvent({ id: "eligible-race", event_type: "race" }),
        makeRawEvent({ id: "ride-excluded", event_type: "ride" }),
        makeRawEvent({ id: "cancelled-excluded", status: "cancelled" }),
        makeRawEvent({ id: "hidden-excluded", visibility: "hidden" }),
        makeRawEvent({ id: "merged-excluded", merged_into_id: "other-id" }),
        makeRawEvent({ id: "past-excluded", start_date: "2026-12-08" }),
        makeRawEvent({
          id: "complete-excluded",
          regulations_url: "https://club.cz/propozice.pdf",
          practical_details: { organizer: { value: { name: "Club" } } },
        }),
      ];

      const selected = await selectFastTrackRaces({ db: createMockDb(), now });
      expect(selected.map((r) => r.id).sort()).toEqual(["eligible-null-type", "eligible-race"]);
    });

    it("prioritizes newest created_at DESC with soonest start_date ASC as tiebreaker, capped by max", async () => {
      mocks.eventRows = [
        makeRawEvent({ id: "older", created_at: "2026-12-08T10:00:00Z", start_date: "2027-01-10" }),
        makeRawEvent({ id: "newer-later", created_at: "2026-12-09T15:00:00Z", start_date: "2027-08-10" }),
        makeRawEvent({ id: "newer-sooner", created_at: "2026-12-09T15:00:00Z", start_date: "2027-03-05" }),
        makeRawEvent({ id: "too-old-72h", created_at: "2026-12-05T10:00:00Z", start_date: "2027-01-05" }),
      ];

      const capped = await selectFastTrackRaces({ db: createMockDb(), now, hours: 72, max: 2 });
      expect(capped.map((r) => r.id)).toEqual(["newer-sooner", "newer-later"]);

      const allMissing = await selectFastTrackRaces({ db: createMockDb(), now, allMissing: true, max: 10 });
      expect(allMissing.map((r) => r.id)).toEqual(["newer-sooner", "newer-later", "older", "too-old-72h"]);
    });

    it("respects locked_fields and skips recently probed fast-track-v1 races unless force is set", async () => {
      mocks.eventRows = [
        makeRawEvent({
          id: "locked-reg-only",
          regulations_url: null,
          practical_details: { organizer: { value: { name: "Already present" } } },
          overrides: { locked_fields: ["regulations_url"] },
        }),
        makeRawEvent({
          id: "locked-reg-but-needs-practical",
          regulations_url: null,
          practical_details: {},
          overrides: [{ locked_fields: ["regulations_url"] }],
        }),
        makeRawEvent({
          id: "recently-probed-silent",
          regulations_url: null,
          practical_details: {},
        }),
        makeRawEvent({
          id: "stale-probed-failed",
          regulations_url: null,
          practical_details: {},
        }),
      ];
      mocks.probeRows = [
        {
          event_id: "recently-probed-silent",
          probe: FAST_TRACK_PROBE,
          outcome: "silent",
          last_attempt_at: "2026-12-08T10:00:00Z",
          attempts: 1,
        },
        {
          event_id: "stale-probed-failed",
          probe: FAST_TRACK_PROBE,
          outcome: "failed",
          last_attempt_at: "2026-12-01T10:00:00Z",
          attempts: 1,
        },
      ];

      const normal = await selectFastTrackRaces({ db: createMockDb(), now });
      expect(normal.map((r) => r.id)).toEqual(["locked-reg-but-needs-practical", "stale-probed-failed"]);
      expect(normal[0]!.lockedFields).toEqual(["regulations_url"]);

      const forced = await selectFastTrackRaces({ db: createMockDb(), now, force: true });
      expect(forced.map((r) => r.id)).toContain("recently-probed-silent");
    });
  });

  describe("Step A — Federation & known portal fast path", () => {
    it("harvests Federciclismo details, saves practical_details, and sets regulations_url respecting locks", async () => {
      const fciUrl = "https://members.federciclismo.it/race/detail/998877";
      const race = makeFastTrackRace({
        id: "fci-race-1",
        name: "Granfondo Città di Brescia",
        start_date: "2027-05-15",
        location: { venue: null, country_code: "IT", municipality: "Brescia" },
      });
      mocks.eventRows = [makeRawEvent({ ...race })];
      mocks.eventSourcesByEvent.set("fci-race-1", [{ source_url: fciUrl }]);
      mocks.readDocument.mockResolvedValue({
        url: fciUrl,
        html: null,
        thin: false,
        text: [
          "Granfondo Città di Brescia",
          "Data: 15/05/2027",
          "Organizzatore: ASD Pedale Bresciano",
          "Telefono: 0301234567",
          "Email: info@pedalebresciano.it",
          "Partenza: Piazzale Arnaldo, Brescia H:08:30",
          "Programma",
          "Percorso Unico",
          "KM: 112",
          "Categorie ammesse: ELMT - M1 - M2 - M3",
          "Servizi: Ampio parcheggio gratuito presso zona partenza.",
          "Quota iscrizione: 40 €",
        ].join("\n"),
      });

      const outcome = await completeRaceFastTrack(race, { db: createMockDb(), apply: true });
      expect(outcome.fciHarvested).toBe(true);
      expect(outcome.regulationsFound).toBe(fciUrl);
      expect(outcome.practicalSavedFields).toEqual(
        expect.arrayContaining(["organizer", "venue", "schedule", "routes", "categories", "parking", "fees"]),
      );
      expect(mocks.savePracticalDetails).toHaveBeenCalledWith(
        "fci-race-1",
        "rev-1",
        expect.objectContaining({
          organizer: expect.objectContaining({ value: expect.objectContaining({ name: "ASD Pedale Bresciano" }) }),
        }),
      );
      expect(mocks.eventUpdates).toContainEqual({
        id: "fci-race-1",
        payload: { regulations_url: fciUrl },
      });
      expect(mocks.factInserts).toContainEqual(
        expect.objectContaining({
          event_id: "fci-race-1",
          field: "regulations_url",
          value: fciUrl,
          method: "federciclismo",
        }),
      );

      // Verify locked regulations_url is NOT overwritten while practical_details still saves
      mocks.eventUpdates = [];
      mocks.savePracticalDetails.mockClear();
      const lockedRace = makeFastTrackRace({
        ...race,
        id: "fci-locked",
        lockedFields: ["regulations_url"],
      });
      mocks.eventRows = [makeRawEvent({ ...lockedRace })];
      mocks.eventSourcesByEvent.set("fci-locked", [{ source_url: fciUrl }]);

      const lockedOutcome = await completeRaceFastTrack(lockedRace, { db: createMockDb(), apply: true });
      expect(lockedOutcome.fciHarvested).toBe(true);
      expect(lockedOutcome.regulationsFound).toBeNull();
      expect(mocks.savePracticalDetails).toHaveBeenCalledTimes(1);
      expect(mocks.eventUpdates).toHaveLength(0);
    });

    it("extracts radgate detail and official links from event_sources", async () => {
      const radgateUrl = "https://radgate.de/ausschreibung/neujahrescross-2027-00000000-0000-0000-0000-000000000001";
      const race = makeFastTrackRace({
        id: "radgate-1",
        name: "3. CCT Pokal - Neujahrescross",
        start_date: "2027-01-03",
        location: { venue: null, country_code: "DE", municipality: "Elsnig" },
      });
      mocks.eventRows = [makeRawEvent({ ...race })];
      mocks.eventSourcesByEvent.set("radgate-1", [{ source_url: radgateUrl }]);
      mocks.readDocument.mockImplementation(async (url: string) => {
        if (url === radgateUrl) {
          return {
            url: radgateUrl,
            thin: false,
            text: "3. CCT Pokal - Neujahrescross Elsnig 03.01.2027",
            html: `<script type="application/ld+json">${JSON.stringify({
              "@type": "SportsEvent",
              name: "3. CCT Pokal - Neujahrescross",
              sport: "Cyclocross",
              startDate: "2027-01-03T09:30:00+01:00",
              location: { name: "Elsnig", address: { addressLocality: "Elsnig", addressCountry: "DE" } },
              organizer: { name: "SSV 1952 Torgau e.V." },
            })}</script>
            <div class="public-schedule-block"><h3>09:30 Uhr · Rennen 1</h3><ul class="public-categories"><li><strong>Schüler U11</strong><span>1 Runden</span></li></ul></div>
            <a href="https://www.neujahrescross.de/ausschreibung.pdf">Offizielle Quelle ansehen</a>`,
          };
        }
        return null;
      });

      const outcome = await completeRaceFastTrack(race, { db: createMockDb(), apply: true });
      expect(outcome.websiteFound).toBeNull();
      expect(outcome.regulationsFound).toBe("https://www.neujahrescross.de/ausschreibung.pdf");
      expect(outcome.practicalSavedFields).toEqual(expect.arrayContaining(["organizer", "schedule", "categories"]));
    });

    it("enriches from radsport-events.de API and direct PDF links in event_sources", async () => {
      const rseSource = "https://radsport-events.de/events/27574";
      const rseRace = makeFastTrackRace({
        id: "rse-1",
        name: "Ultrabiking Sardinia",
        start_date: "2027-10-13",
        end_date: "2027-10-17",
        location: { venue: null, country_code: "IT", municipality: "Alghero" },
      });
      mocks.eventRows = [makeRawEvent({ ...rseRace })];
      mocks.eventSourcesByEvent.set("rse-1", [{ source_url: rseSource }]);
      mocks.fetchBot.mockResolvedValue(
        new Response(
          JSON.stringify({
            id: 27574,
            title: "Ultrabiking Sardinia",
            city: "Alghero",
            country: "IT",
            eventDate: "2027-10-13",
            endDate: "2027-10-17",
            organizer: "UltraBiking Sardinia Asd",
            organizerUrl: "https://www.ultrabikingsardinia.com/",
            category: "ROAD",
            eventType: "ULTRA",
            status: "PUBLISHED",
            distances: [{ distanceKm: 1000, elevationMeters: 19000, label: "Full" }],
            links: [
              { url: "https://www.ultrabikingsardinia.com/regolamento.pdf", type: "REGULATIONS", visibility: "PUBLIC" },
              { url: "https://www.ultrabikingsardinia.com/iscrizione.html", type: "REGISTRATION", visibility: "PUBLIC" },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      mocks.readDocument.mockResolvedValue(null);

      const rseOutcome = await completeRaceFastTrack(rseRace, { db: createMockDb(), apply: true });
      expect(rseOutcome.websiteFound).toBe("https://www.ultrabikingsardinia.com/");
      expect(rseOutcome.regulationsFound).toBe("https://www.ultrabikingsardinia.com/regolamento.pdf");
      expect(rseOutcome.practicalSavedFields).toEqual(expect.arrayContaining(["organizer", "routes"]));

      // Direct PDF in event_sources
      mocks.eventUpdates = [];
      mocks.factInserts = [];
      mocks.savePracticalDetails.mockClear();
      const pdfSource = "https://club.cz/files/propozice-okolo-brna-2027.pdf";
      const pdfRace = makeFastTrackRace({
        id: "pdf-src-1",
        name: "Okolo Brna",
        start_date: "2027-06-20",
        website_url: "https://club.cz/zavod/",
      });
      mocks.eventRows = [makeRawEvent({ ...pdfRace })];
      mocks.eventSourcesByEvent.set("pdf-src-1", [{ source_url: pdfSource }]);
      mocks.readDocument.mockResolvedValue({
        url: pdfSource,
        html: null,
        thin: false,
        text: [
          "Propozice – Okolo Brna 2027",
          "Silniční cyklistický závod v Brně",
          "Termín: 20. 6. 2027",
          "Pořadatel: Cykloklub Brno",
          "Program 20. 6. 2027",
          "09:30 Muži Elite",
        ].join("\n"),
      });

      const pdfOutcome = await completeRaceFastTrack(pdfRace, { db: createMockDb(), apply: true });
      expect(pdfOutcome.regulationsFound).toBe(pdfSource);
      expect(pdfOutcome.practicalSavedFields).toEqual(expect.arrayContaining(["organizer", "schedule"]));
    });
  });

  describe("Steps B, C, D — Website discovery, regulations discovery, deterministic extraction", () => {
    it("filters out aggregator/calendar/article hits and chains verified official website -> regulations PDF -> practical extraction", async () => {
      const officialUrl = "https://www.okolobrnacup.cz/zavod-2027/";
      const pdfUrl = "https://www.okolobrnacup.cz/files/propozice-2027.pdf";
      const race = makeFastTrackRace({
        id: "chain-1",
        name: "Okolo Brna",
        start_date: "2027-06-20",
        location: { venue: null, country_code: "CZ", municipality: "Brno" },
      });
      mocks.eventRows = [makeRawEvent({ ...race })];

      mocks.runWebSearch.mockResolvedValue({
        provider: "searxng",
        hits: [
          { url: "https://www.facebook.com/okolobrna", title: "Okolo Brna FB", description: "" },
          { url: "https://radsport-events.de/events/12345", title: "Okolo Brna", description: "" },
          { url: "https://kalendar.winspace.cz/zavod/okolo-brna", title: "Okolo Brna", description: "" },
          { url: "https://my.raceresult.com/334455/", title: "Okolo Brna Entry", description: "" },
          { url: "https://www.cyklonovinky.cz/aktuality/okolo-brna-2027", title: "News", description: "" },
          { url: officialUrl, title: "Okolo Brna 2027", description: "" },
        ],
      });

      mocks.siteDocuments.mockResolvedValue([
        { url: "https://www.okolobrnacup.cz/files/propozice-2025.pdf" },
        { url: "https://www.okolobrnacup.cz/files/stanovy.pdf" },
        { url: pdfUrl },
      ]);

      mocks.readDocument.mockImplementation(async (url: string) => {
        if (url === officialUrl) {
          return {
            url: officialUrl,
            thin: false,
            text: "",
            html: `<html><body><h1>Okolo Brna 2027</h1><p>Silniční cyklistický závod v Brně dne 20. 6. 2027. Kolo a MTB.</p><a href="${pdfUrl}">Propozice 2027</a></body></html>`,
          };
        }
        if (url === pdfUrl) {
          return {
            url: pdfUrl,
            thin: false,
            html: null,
            text: [
              "Propozice – Okolo Brna 2027",
              "Silniční cyklistický závod v Brně",
              "Termín: 20. 6. 2027",
              "Pořadatel: Cykloklub Brno",
              "Místo konání: Velodrom Brno",
              "Program 20. 6. 2027",
              "09:30 Muži Elite",
              "10:15 Ženy a Junioři",
            ].join("\n"),
          };
        }
        return null;
      });

      const outcome = await completeRaceFastTrack(race, { db: createMockDb(), apply: true });
      expect(outcome.websiteFound).toBe(officialUrl);
      expect(outcome.regulationsFound).toBe(pdfUrl);
      expect(outcome.practicalSavedFields).toEqual(expect.arrayContaining(["organizer", "venue", "schedule"]));
      expect(mocks.eventUpdates).toEqual([
        { id: "chain-1", payload: { website_url: officialUrl } },
        { id: "chain-1", payload: { regulations_url: pdfUrl } },
      ]);
      // Website update bumped public_revision, so savePracticalDetails receives the refreshed revision!
      expect(mocks.savePracticalDetails).toHaveBeenCalledWith(
        "chain-1",
        "rev-updated-2",
        expect.objectContaining({
          organizer: expect.objectContaining({ value: { name: "Cykloklub Brno" } }),
          venue: expect.objectContaining({ value: expect.objectContaining({ name: "Velodrom Brno" }) }),
        }),
      );
      expect(mocks.probeDeletes).toContain("chain-1");
    });

    it("rejects search candidates whose page text is not about the race", async () => {
      const wrongUrl = "https://www.random-club.cz/okolo-brna-fake/";
      const race = makeFastTrackRace({
        id: "junk-reject",
        name: "Okolo Brna",
        start_date: "2027-06-20",
        location: { venue: null, country_code: "CZ", municipality: "Brno" },
      });
      mocks.eventRows = [makeRawEvent({ ...race })];
      mocks.runWebSearch.mockResolvedValue({
        provider: "searxng",
        hits: [{ url: wrongUrl, title: "Okolo Brna", description: "" }],
      });
      mocks.readDocument.mockResolvedValue({
        url: wrongUrl,
        html: "<html><body><h1>Okolo Brna běh a chůze 2025</h1><p>Atletický běh 10 km.</p></body></html>",
        text: "",
        thin: false,
      });

      const outcome = await completeRaceFastTrack(race, { db: createMockDb(), apply: true });
      expect(outcome.websiteFound).toBeNull();
      expect(outcome.regulationsFound).toBeNull();
      expect(mocks.eventUpdates).toHaveLength(0);
      expect(mocks.probeUpserts).toContainEqual(
        expect.objectContaining({ event_id: "junk-reject", probe: FAST_TRACK_PROBE, outcome: "silent" }),
      );
    });

    it("discovers /propozice HTML regulations page and respects website_url & practical_details locks", async () => {
      const regPage = "https://www.zavodbrno.cz/propozice/";
      const race = makeFastTrackRace({
        id: "html-reg-1",
        name: "Okolo Brna",
        start_date: "2027-06-20",
        website_url: null,
        lockedFields: ["website_url", "practical_details"],
      });
      mocks.eventRows = [makeRawEvent({ ...race })];
      // Step B must NOT run search when website_url is locked
      const searchRaceOutcome = await completeRaceFastTrack(race, { db: createMockDb(), apply: true });
      expect(mocks.runWebSearch).not.toHaveBeenCalled();
      expect(searchRaceOutcome.websiteFound).toBeNull();

      // Now with website_url already set, Step C finds /propozice/ and respects practical_details lock
      const withSite = makeFastTrackRace({
        ...race,
        id: "html-reg-2",
        website_url: "https://www.zavodbrno.cz/",
        lockedFields: ["practical_details"],
      });
      mocks.eventRows = [makeRawEvent({ ...withSite })];
      mocks.siteDocuments.mockResolvedValue([{ url: regPage, label: "Propozice" }]);
      mocks.readDocument.mockResolvedValue({
        url: regPage,
        thin: false,
        text: "",
        html: "<html><body><h1>Propozice Okolo Brna 2027</h1><p>Silniční cyklistický závod Brno 20. 6. 2027.</p><p>Pořadatel: SK Brno</p></body></html>",
      });

      const outcome = await completeRaceFastTrack(withSite, { db: createMockDb(), apply: true });
      expect(outcome.regulationsFound).toBe(regPage);
      expect(outcome.practicalSavedFields).toEqual([]);
      expect(mocks.savePracticalDetails).not.toHaveBeenCalled();
      expect(mocks.eventUpdates).toContainEqual({ id: "html-reg-2", payload: { regulations_url: regPage } });
    });
  });

  describe("Concurrency, timeout isolation, and dry-run vs apply", () => {
    it("isolates a hanging race timeout so other races complete cleanly", async () => {
      const hangingRace = makeRawEvent({
        id: "hang-1",
        name: "Hanging Race",
        start_date: "2027-07-01",
        created_at: "2026-12-09T18:00:00Z",
        website_url: "https://hang.test/",
      });
      const healthyUrl = "https://healthy.test/okolo-prahy/";
      const healthyReg = "https://healthy.test/propozice-2027.pdf";
      const healthyRace = makeRawEvent({
        id: "ok-2",
        name: "Okolo Prahy",
        start_date: "2027-07-02",
        created_at: "2026-12-09T17:00:00Z",
        website_url: healthyUrl,
        location: { venue: null, country_code: "CZ", municipality: "Praha" },
      });
      mocks.eventRows = [hangingRace, healthyRace];

      mocks.siteDocuments.mockImplementation(async (site: string) => {
        if (site.includes("hang.test")) {
          // Never resolves: simulates hung upstream server
          return new Promise(() => {});
        }
        return [{ url: healthyReg }];
      });

      mocks.readDocument.mockImplementation(async (url: string) => {
        if (url === healthyReg) {
          return {
            url: healthyReg,
            html: null,
            thin: false,
            text: [
              "Propozice – Okolo Prahy 2027",
              "Silniční cyklistický závod",
              "Termín: 2. 7. 2027",
              "Pořadatel: SK Praha",
              "Program 2. 7. 2027",
              "10:00 Start Muži",
            ].join("\n"),
          };
        }
        return null;
      });

      const summary = await runFastTrack({
        db: createMockDb(),
        apply: true,
        concurrency: 2,
        perRaceTimeoutMs: 40,
        seconds: 10,
        now: Date.parse("2026-12-09T20:00:00Z"),
      });

      expect(summary.considered).toBe(2);
      expect(summary.processed).toBe(2);
      expect(summary.timedOut).toBe(1);
      expect(summary.regulationsFound).toBe(1);
      expect(summary.practicalSaved).toBe(1);
      expect(summary.errors).toBe(0);
      expect(mocks.probeUpserts).toContainEqual(
        expect.objectContaining({ event_id: "hang-1", probe: FAST_TRACK_PROBE, outcome: "failed" }),
      );
      expect(mocks.probeDeletes).toContain("ok-2");
    });

    it("executes zero DB writes in dry-run mode while reporting expected findings", async () => {
      const regUrl = "https://club.cz/propozice-2027.pdf";
      mocks.eventRows = [
        makeRawEvent({
          id: "dry-1",
          name: "Okolo Brna",
          start_date: "2027-06-20",
          created_at: "2026-12-09T19:00:00Z",
          website_url: "https://club.cz/zavod/",
        }),
      ];
      mocks.siteDocuments.mockResolvedValue([{ url: regUrl }]);
      mocks.readDocument.mockResolvedValue({
        url: regUrl,
        html: null,
        thin: false,
        text: [
          "Propozice – Okolo Brna 2027",
          "Cyklistický závod v Brně",
          "Termín: 20. 6. 2027",
          "Pořadatel: Cykloklub Brno",
          "Program 20. 6. 2027",
          "09:00 Elite",
        ].join("\n"),
      });

      const drySummary = await runFastTrack({
        db: createMockDb(),
        apply: false,
        now: Date.parse("2026-12-09T20:00:00Z"),
      });

      expect(drySummary.considered).toBe(1);
      expect(drySummary.processed).toBe(1);
      expect(drySummary.regulationsFound).toBe(1);
      expect(drySummary.practicalSaved).toBe(1);
      expect(mocks.eventUpdates).toHaveLength(0);
      expect(mocks.factInserts).toHaveLength(0);
      expect(mocks.probeUpserts).toHaveLength(0);
      expect(mocks.probeDeletes).toHaveLength(0);
      expect(mocks.savePracticalDetails).not.toHaveBeenCalled();
    });
  });

  describe("CLI option parsing", () => {
    it("defaults to dry-run and parses all CLI flags cleanly", () => {
      expect(parseFastTrackArgs([])).toEqual({
        apply: false,
        hours: 72,
        allMissing: false,
        max: 25,
        seconds: 180,
        concurrency: 4,
        ids: undefined,
        force: false,
        verbose: false,
      });

      expect(
        parseFastTrackArgs([
          "--apply",
          "--hours=48",
          "--all-missing",
          "--max=10",
          "--seconds=90",
          "--concurrency=2",
          "--ids=id1,id2",
          "--force",
        ]),
      ).toEqual({
        apply: true,
        hours: 48,
        allMissing: true,
        max: 10,
        seconds: 90,
        concurrency: 2,
        ids: ["id1", "id2"],
        force: true,
        verbose: false,
      });

      expect(parseFastTrackArgs(["--apply", "--dry-run"]).apply).toBe(false);
    });
  });
});
