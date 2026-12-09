import { describe, expect, it, vi } from "vitest";
import { extractJsonLdPractical } from "@/lib/catalog/jsonld-extractor";
import { enrichPracticalDetails } from "@/lib/catalog/practical-enrichment";
import { practicalDetailsSchema } from "@/lib/practical-details";

const enrichmentMocks = vi.hoisted(() => ({
  from: vi.fn(),
  rpc: vi.fn(),
  read: vi.fn(),
  ask: vi.fn(),
  rows: [] as Record<string, unknown>[],
  updates: [] as { table: string; payload: Record<string, unknown> }[],
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabase: () => ({ from: enrichmentMocks.from, rpc: enrichmentMocks.rpc }),
}));
vi.mock("@/lib/supabase/read-all", () => ({
  readAllRows: async (query: (from: number, to: number) => { table: string }) =>
    query(0, 999).table === "events" ? enrichmentMocks.rows : [],
}));
vi.mock("@/lib/catalog/regulation-ages", () => ({ readDocument: enrichmentMocks.read }));
vi.mock("@/lib/catalog/facts", () => ({ alreadyRead: async () => false, markRead: async () => {} }));
vi.mock("@/lib/llm/anthropic", async (orig) => ({ ...(await orig<object>()), askJson: enrichmentMocks.ask }));
vi.mock("@/lib/catalog/web-search", () => ({ webSearchAvailable: () => false, runWebSearch: async () => ({ hits: [] }) }));

const wrapHtml = (...scripts: string[]) =>
  `<!doctype html><html><head>${scripts.map((s) => `<script type="application/ld+json">${s}</script>`).join("")}</head><body></body></html>`;

describe("extractJsonLdPractical", () => {
  it("extracts venue, organizer, fees, schedule, and registrationUrl from a SportsEvent node with verbatim quotes", () => {
    const ld = {
      "@context": "https://schema.org",
      "@type": "SportsEvent",
      name: "Krakonošův cyklomaraton 2027",
      startDate: "2027-06-12T09:30:00+02:00",
      doorTime: "2027-06-12T07:30:00+02:00",
      location: {
        "@type": "Place",
        name: "Krakonošovo náměstí",
        address: {
          "@type": "PostalAddress",
          streetAddress: "Krakonošovo náměstí 1",
          addressLocality: "Trutnov",
          postalCode: "541 01",
          addressCountry: "CZ",
        },
        geo: {
          "@type": "GeoCoordinates",
          latitude: 50.561,
          longitude: 15.9127,
        },
      },
      organizer: {
        "@type": "Organization",
        name: "Krakonošův cykloklub z.s.",
        email: "mailto:info@krakonosuvcyklomaraton.cz",
        url: "https://krakonosuvcyklomaraton.cz/",
        telephone: "+420 777 123 456",
      },
      offers: [
        {
          "@type": "Offer",
          name: "Dlouhá trasa — včasná registrace",
          price: 650,
          priceCurrency: "CZK",
          validThrough: "2027-05-31T23:59:59+02:00",
          url: "https://sportsoft.cz/cs/zavod/overview/9876",
        },
        {
          "@type": "Offer",
          name: "Krátká trasa",
          price: "450,50",
          priceCurrency: "CZK",
          url: "https://sportsoft.cz/cs/zavod/overview/9876",
        },
      ],
    };
    const rawJson = JSON.stringify(ld, null, 2);
    const url = "https://krakonosuvcyklomaraton.cz/propozice";
    const result = extractJsonLdPractical(wrapHtml(rawJson), url, {
      name: "Krakonošův cyklomaraton",
      startDate: "2027-06-12",
      municipality: "Trutnov",
      country: "CZ",
    });

    expect(result.method).toBe("jsonld");
    expect(result.registrationUrl).toBe("https://sportsoft.cz/cs/zavod/overview/9876");
    expect(() => practicalDetailsSchema.parse(result.details)).not.toThrow();

    expect(result.details.venue?.value).toEqual({
      name: "Krakonošovo náměstí",
      streetAddress: "Krakonošovo náměstí 1",
      locality: "Trutnov",
      postalCode: "541 01",
      countryCode: "CZ",
      precision: "venue",
      lat: 50.561,
      lng: 15.9127,
    });
    expect(result.details.organizer?.value).toEqual({
      name: "Krakonošův cykloklub z.s.",
      email: "info@krakonosuvcyklomaraton.cz",
      url: "https://krakonosuvcyklomaraton.cz/",
      phone: "+420 777 123 456",
    });
    expect(result.details.fees?.value).toHaveLength(2);
    expect(result.details.fees?.value[0]).toMatchObject({
      label: "Dlouhá trasa — včasná registrace",
      amount: 650,
      currency: "CZK",
      validUntil: "2027-05-31",
      url: "https://sportsoft.cz/cs/zavod/overview/9876",
    });
    expect(result.details.fees?.value[1]).toMatchObject({
      label: "Krátká trasa",
      amount: 450.5,
      currency: "CZK",
    });
    expect(result.details.schedule?.value).toEqual([
      expect.objectContaining({ label: "Doors open", date: "2027-06-12", time: "07:30" }),
      expect.objectContaining({ label: "Krakonošův cyklomaraton 2027", date: "2027-06-12", time: "09:30" }),
    ]);

    // Every fact carries sourceUrl and a verbatim substring of the JSON-LD text
    for (const fact of Object.values(result.details)) {
      expect(fact?.sourceUrl).toBe(url);
      expect(rawJson.includes(fact!.quote)).toBe(true);
    }
  });

  it("handles @graph, top-level arrays, AggregateOffer, and ±3 day date tolerance", () => {
    const graphDoc = {
      "@context": "https://schema.org",
      "@graph": [
        { "@type": "WebSite", name: "Club Site" },
        {
          "@type": "Event",
          name: "Gran Fondo Brenner",
          startDate: "2027-07-19",
          location: {
            "@type": "Place",
            name: "Brenner",
            address: { addressLocality: "Brenner", addressCountry: "Italy" },
          },
          offers: {
            "@type": "AggregateOffer",
            offers: [{ "@type": "Offer", name: "Standard", price: 55, priceCurrency: "EUR", url: "/registration" }],
          },
        },
      ],
    };

    const result = extractJsonLdPractical(
      wrapHtml(JSON.stringify([graphDoc])),
      "https://brenner.test/en/race",
      { name: "Gran Fondo Brenner", startDate: "2027-07-18" },
    );

    expect(result.details.venue?.value).toEqual({
      name: "Brenner",
      locality: "Brenner",
      countryCode: "IT",
      precision: "municipality",
    });
    expect(result.details.fees?.value[0]).toMatchObject({
      label: "Standard",
      amount: 55,
      currency: "EUR",
      url: "https://brenner.test/registration",
    });
    expect(result.registrationUrl).toBe("https://brenner.test/registration");
    // Date-only startDate must not fabricate a 00:00 schedule entry
    expect(result.details.schedule).toBeUndefined();
  });

  it("does not fabricate a 00:00 schedule entry from midnight ISO placeholders", () => {
    const ld = {
      "@type": "SportsEvent",
      name: "Midnight Test",
      startDate: "2027-05-01T00:00:00",
      organizer: { name: "Club Test" },
    };
    const result = extractJsonLdPractical(wrapHtml(JSON.stringify(ld)), "https://club.test/race", {
      name: "Midnight Test",
      startDate: "2027-05-01",
    });
    expect(result.details.schedule).toBeUndefined();
    expect(result.details.organizer?.value.name).toBe("Club Test");
  });

  it("rejects nodes from a different year or outside ±3 days", () => {
    const wrongYear = {
      "@type": "SportsEvent",
      name: "Spring Classic",
      startDate: "2026-05-01T10:00:00",
      organizer: { name: "Wrong Year Club" },
    };
    const farDate = {
      "@type": "SportsEvent",
      name: "Spring Classic",
      startDate: "2027-05-10T10:00:00",
      organizer: { name: "Far Date Club" },
    };

    expect(
      extractJsonLdPractical(wrapHtml(JSON.stringify(wrongYear)), "https://club.test/", {
        name: "Spring Classic",
        startDate: "2027-05-01",
      }).details,
    ).toEqual({});

    expect(
      extractJsonLdPractical(wrapHtml(JSON.stringify(farDate)), "https://club.test/", {
        name: "Spring Classic",
        startDate: "2027-05-01",
      }).details,
    ).toEqual({});
  });

  it("picks the matching race when multiple Event nodes appear and tolerates malformed JSON blocks", () => {
    const valid = {
      "@type": "WebPage",
      mainEntity: [
        {
          "@type": "SportsEvent",
          name: "Other City Run",
          startDate: "2027-08-15T09:00:00",
          organizer: { name: "Running Org" },
        },
        {
          "@type": "SportsEvent",
          name: "Sudety MTB Challenge",
          startDate: "2027-08-15T08:30:00",
          organizer: { name: "MTB Sudety" },
        },
      ],
    };

    const html = wrapHtml("{not valid json!!", JSON.stringify(valid));
    const result = extractJsonLdPractical(html, "https://sudety.test/race", {
      name: "Sudety MTB Challenge",
      startDate: "2027-08-15",
    });

    expect(result.details.organizer?.value.name).toBe("MTB Sudety");
    expect(result.details.schedule?.value[0]?.time).toBe("08:30");
  });

  it("rejects login, account, social, and homepage links as registrationUrl", () => {
    for (const offerUrl of [
      "https://club.test/login",
      "https://www.facebook.com/events/123",
      "https://club.test/",
    ]) {
      const ld = {
        "@type": "Event",
        name: "Local Race",
        startDate: "2027-05-01",
        offers: { price: 20, priceCurrency: "EUR", url: offerUrl },
      };
      const result = extractJsonLdPractical(wrapHtml(JSON.stringify(ld)), "https://club.test/", {
        name: "Local Race",
        startDate: "2027-05-01",
      });
      expect(result.registrationUrl).toBeUndefined();
    }
  });
});

describe("practical-enrichment JSON-LD and multi-subpage integration", () => {
  function setupDb() {
    enrichmentMocks.updates = [];
    enrichmentMocks.from.mockImplementation((table: string) => {
      const query: Record<string, unknown> = {
        table,
        single: async () => ({ data: { public_revision: "rev-1", practical_details: {} }, error: null }),
        maybeSingle: async () => ({ data: { locked_fields: [] }, error: null }),
        upsert: async () => ({ error: null }),
        update: (payload: Record<string, unknown>) => { enrichmentMocks.updates.push({ table, payload }); return query; },
        insert: async () => ({ error: null }),
      };
      for (const name of ["select", "eq", "gte", "lte", "is", "not", "or", "order", "range", "in"]) {
        query[name] = () => Object.assign(Promise.resolve({ error: null }), query);
      }
      return query;
    });
    enrichmentMocks.rpc.mockResolvedValue({ data: { status: "saved", changed: ["venue", "organizer", "fees", "schedule"], skipped: [] }, error: null });
  }

  it("extracts JSON-LD facts deterministically before askJson and saves registration_url from offers.url", async () => {
    setupDb();
    enrichmentMocks.rows = [{
      id: "race-jsonld",
      name: "Krakonošův cyklomaraton",
      start_date: "2027-06-12",
      public_revision: "rev-1",
      practical_details: {},
      website_url: "https://krakonos.test/zavod",
      regulations_url: null,
      registration_url: null,
      location: { country_code: "CZ", municipality: "Trutnov" },
    }];
    const html = `<html><head><script type="application/ld+json">${JSON.stringify({
      "@type": "SportsEvent",
      name: "Krakonošův cyklomaraton 2027",
      startDate: "2027-06-12T09:30:00",
      location: { "@type": "Place", name: "Náměstí Trutnov", address: { addressLocality: "Trutnov", addressCountry: "CZ" } },
      organizer: { "@type": "Organization", name: "CK Trutnov", email: "info@krakonos.test" },
      offers: { "@type": "Offer", name: "Startovné", price: 600, priceCurrency: "CZK", url: "https://sportsoft.cz/cs/zavod/overview/555" },
    })}</script></head><body><h1>Krakonošův cyklomaraton</h1><p>12. 6. 2027 Trutnov</p></body></html>`;
    enrichmentMocks.read.mockReset();
    enrichmentMocks.ask.mockReset();
    enrichmentMocks.read.mockResolvedValue({ url: "https://krakonos.test/zavod", text: "Krakonošův cyklomaraton 12. 6. 2027 Trutnov", html, thin: false });

    const audit = vi.fn();
    const res = await enrichPracticalDetails({ ids: ["race-jsonld"], max: 1, structuredOnly: true, apply: true, audit });

    expect(res).toMatchObject({ read: 1, changedFacts: 4, linksSaved: 1, costUsd: 0 });
    expect(enrichmentMocks.ask).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith(expect.objectContaining({
      checked: expect.objectContaining({
        details: expect.objectContaining({
          venue: expect.objectContaining({ value: expect.objectContaining({ name: "Náměstí Trutnov" }) }),
          organizer: expect.objectContaining({ value: expect.objectContaining({ name: "CK Trutnov" }) }),
          fees: expect.anything(),
          schedule: expect.anything(),
        }),
      }),
    }));
    expect(enrichmentMocks.updates).toContainEqual({
      table: "events",
      payload: { registration_url: "https://sportsoft.cz/cs/zavod/overview/555" },
    });
  });

  it("combines partial schedule/fee signals across multiple subpages of the same site so askJson is not skipped", async () => {
    setupDb();
    enrichmentMocks.rows = [{
      id: "race-subpages",
      name: "Moravský okruh",
      start_date: "2027-07-10",
      public_revision: "rev-1",
      practical_details: {},
      website_url: "https://morava.test/",
      regulations_url: null,
      registration_url: null,
      location: { country_code: "CZ", municipality: "Olomouc" },
    }];
    enrichmentMocks.read.mockReset();
    enrichmentMocks.ask.mockReset();
    enrichmentMocks.read.mockImplementation(async (url: string) => {
      if (url === "https://morava.test/") {
        return {
          text: "Moravský okruh 10. 7. 2027 Olomouc cyklistika",
          html: `<h1>Moravský okruh 10. 7. 2027 Olomouc</h1><a href="/program">Program</a><a href="/startovne">Startovne</a>`,
          thin: false,
        };
      }
      if (url === "https://morava.test/program") {
        // Only 1 time here (< 2), so individually documentKind === "no_details"
        return {
          text: "Moravský okruh 10. 7. 2027 Olomouc cyklistika\nStart hlavního závodu 09:30",
          html: null,
          thin: false,
        };
      }
      if (url === "https://morava.test/startovne") {
        // Only 1 time here (< 2) and price without repeated fee word in text (word is in URL /startovne) -> individually "no_details"
        return {
          text: "Moravský okruh 10. 7. 2027 Olomouc cyklistika\nRegistrace na místě 11:00\nDospělí 450 Kč",
          html: null,
          thin: false,
        };
      }
      return null;
    });
    enrichmentMocks.ask.mockResolvedValue({
      json: { facts: [] },
      usage: { tokensIn: 10, tokensOut: 5, costUsd: 0.001 },
    });

    const res = await enrichPracticalDetails({ ids: ["race-subpages"], max: 1 });
    expect(res.read).toBe(1);
    expect(enrichmentMocks.ask).toHaveBeenCalledOnce();
  });
});
