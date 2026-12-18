import { describe, expect, it } from "vitest";
import { pageAsText } from "@/lib/watcher/extractors/llm-calendar";
import { extractUrlsFromText } from "@/lib/catalog/regulation-ages";
import { verifyPracticalExtraction } from "@/lib/catalog/practical-extraction";
import { hasRouteMediaLink, isRouteSubpageUrl } from "@/lib/catalog/practical-enrichment";

describe("pageAsText navigation and route-map iframe extraction", () => {
  const base = "https://zavod.cz/propozice";

  it("keeps same-host route/practical links and route-platform links from nav/header in links without polluting text", () => {
    const html = `
      <html><body>
        <header>
          <nav>
            <a href="/trasy">Trasy závodu</a>
            <a href="/mapa">Mapa</a>
            <a href="/kontakt">Kontakt</a>
            <a href="/files/okruh.gpx">GPX ke stažení</a>
            <a href="https://mapy.cz/s/abc123">Mapa na Mapy.cz</a>
            <a href="https://example.org/trasy">Cizí web</a>
          </nav>
        </header>
        <main>
          <h1>Velká cena 2027</h1>
          <p>Start v sobotu 10:00.</p>
        </main>
        <footer><a href="/gdpr">Ochrana údajů</a></footer>
      </body></html>
    `;
    const { text, links } = pageAsText(html, base);
    expect(text).toContain("Velká cena 2027");
    expect(text).toContain("Start v sobotu 10:00.");
    expect(text).not.toContain("Trasy závodu");
    expect(text).not.toContain("Kontakt");
    expect(text).not.toContain("Ochrana údajů");

    expect(links.has("https://zavod.cz/trasy")).toBe(true);
    expect(links.has("https://zavod.cz/mapa")).toBe(true);
    expect(links.has("https://zavod.cz/files/okruh.gpx")).toBe(true);
    expect(links.has("https://mapy.cz/s/abc123")).toBe(true);
    expect(links.has("https://zavod.cz/kontakt")).toBe(false);
    expect(links.has("https://example.org/trasy")).toBe(false);
    expect(links.has("https://zavod.cz/gdpr")).toBe(false);
  });

  it("preserves route-map iframes in links and inline text while stripping embed noise", () => {
    const html = `
      <html><body>
        <main>
          <h2>Trasa A 50 km</h2>
          <iframe src="https://frame.mapy.cz/s/trasa50"></iframe>
          <h2>Trasa B 80 km</h2>
          <iframe data-src="https://ridewithgps.com/embeds?type=route&id=12345&sampleGraph=true"></iframe>
          <h2>Trasa C 30 km</h2>
          <iframe src="https://www.komoot.com/tour/987654/embed?share_token=xyz"></iframe>
          <iframe src="https://www.youtube.com/embed/video123"></iframe>
        </main>
      </body></html>
    `;
    const { text, links } = pageAsText(html, base);
    expect(links.has("https://mapy.cz/s/trasa50")).toBe(true);
    expect(links.has("https://ridewithgps.com/routes/12345")).toBe(true);
    expect(links.has("https://www.komoot.com/tour/987654?share_token=xyz")).toBe(true);
    expect(links.has("https://www.youtube.com/embed/video123")).toBe(false);

    expect(text).toContain("[Mapa trasy](https://mapy.cz/s/trasa50)");
    expect(text).toContain("[Mapa trasy](https://ridewithgps.com/routes/12345)");
    expect(text).toContain("[Mapa trasy](https://www.komoot.com/tour/987654?share_token=xyz)");
    expect(text).not.toContain("youtube.com");
  });
});

describe("extractUrlsFromText", () => {
  it("extracts and deduplicates Mapy.cz and GPX URLs from PDF text while trimming trailing punctuation", () => {
    const pdfPlainText = `
      Propozice závodu 2027
      Trasa A 50 km: mapa na (https://mapy.cz/s/trasaA), GPX soubor https://zavod.cz/files/trasa-a.gpx.
      Opakování: <https://mapy.cz/s/trasaA>; další info https://www.komoot.com/tour/112233]!
    `;
    expect(extractUrlsFromText(pdfPlainText)).toEqual([
      "https://mapy.cz/s/trasaA",
      "https://zavod.cz/files/trasa-a.gpx",
      "https://www.komoot.com/tour/112233",
    ]);
  });
});

describe("verifyPracticalExtraction route links in PDFs and HTML", () => {
  const url = "https://zavod.cz/propozice-2027.pdf";
  const pdfText = [
    "Velká cena Brna 2027",
    "Datum: 15. 5. 2027, Brno",
    "Trasa A 55 km, převýšení 1200 m, GPX: https://zavod.cz/a.gpx, mapa: https://mapy.cz/s/brnoA",
    "Krátká trasa bez délky: https://www.komoot.com/tour/555666",
  ].join("\n");

  it("accepts gpxUrl and mapUrl found literally in PDF text even when doc.links is empty", () => {
    const result = verifyPracticalExtraction(
      {
        facts: {
          routes: {
            value: [
              {
                name: "Trasa A",
                distanceKm: 55,
                elevationM: 1200,
                gpxUrl: "https://zavod.cz/a.gpx",
                mapUrl: "https://mapy.cz/s/brnoA",
                sourceQuote: "Trasa A 55 km, převýšení 1200 m, GPX: https://zavod.cz/a.gpx, mapa: https://mapy.cz/s/brnoA",
                sourceUrl: url,
              },
              {
                name: "Krátká trasa",
                mapUrl: "https://www.komoot.com/tour/555666",
                sourceQuote: "Krátká trasa bez délky: https://www.komoot.com/tour/555666",
                sourceUrl: url,
              },
            ],
            quote: "Trasa A 55 km, převýšení 1200 m, GPX: https://zavod.cz/a.gpx, mapa: https://mapy.cz/s/brnoA",
            source_url: url,
            identity_quote: "Velká cena Brna 2027",
            edition_quote: "Velká cena Brna 2027",
            status: "current",
          },
        },
      },
      {
        name: "Velká cena Brna",
        startDate: "2027-05-15",
        municipality: "Brno",
        ownUrls: [url],
        documents: [{ url, text: pdfText, links: [] }],
      },
    );

    expect(result.rejected).toEqual([]);
    expect(result.details.routes?.value).toHaveLength(2);
    expect(result.details.routes?.value[0]).toMatchObject({
      name: "Trasa A",
      distanceKm: 55,
      elevationM: 1200,
      gpxUrl: "https://zavod.cz/a.gpx",
      mapUrl: "https://mapy.cz/s/brnoA",
    });
    expect(result.details.routes?.value[1]).toMatchObject({
      name: "Krátká trasa",
      mapUrl: "https://www.komoot.com/tour/555666",
    });
  });

  it("drops hallucinated gpxUrl/mapUrl not present in doc.links or doc.text", () => {
    const result = verifyPracticalExtraction(
      {
        facts: {
          routes: {
            value: [
              {
                name: "Trasa A",
                distanceKm: 55,
                gpxUrl: "https://zavod.cz/fake.gpx",
                mapUrl: "https://mapy.cz/s/fake",
                sourceQuote: "Trasa A 55 km, převýšení 1200 m, GPX: https://zavod.cz/a.gpx, mapa: https://mapy.cz/s/brnoA",
                sourceUrl: url,
              },
            ],
            quote: "Trasa A 55 km, převýšení 1200 m, GPX: https://zavod.cz/a.gpx, mapa: https://mapy.cz/s/brnoA",
            source_url: url,
            identity_quote: "Velká cena Brna 2027",
            edition_quote: "Velká cena Brna 2027",
            status: "current",
          },
        },
      },
      {
        name: "Velká cena Brna",
        startDate: "2027-05-15",
        municipality: "Brno",
        ownUrls: [url],
        documents: [{ url, text: pdfText, links: ["https://zavod.cz/a.gpx"] }],
      },
    );

    expect(result.details.routes?.value[0]).not.toHaveProperty("gpxUrl");
    expect(result.details.routes?.value[0]).not.toHaveProperty("mapUrl");
  });
});

describe("route subpage and media link helpers", () => {
  it("identifies route subpage URLs without matching direct GPX files or sitemaps", () => {
    expect(isRouteSubpageUrl("https://zavod.cz/trasy")).toBe(true);
    expect(isRouteSubpageUrl("https://zavod.cz/2027/mapa-trati")).toBe(true);
    expect(isRouteSubpageUrl("https://zavod.cz/routes")).toBe(true);
    expect(isRouteSubpageUrl("https://zavod.cz/strecke")).toBe(true);
    expect(isRouteSubpageUrl("https://zavod.cz/gpx")).toBe(true);
    expect(isRouteSubpageUrl("https://zavod.cz/trasa.gpx")).toBe(false);
    expect(isRouteSubpageUrl("https://zavod.cz/sitemap.xml")).toBe(false);
    expect(isRouteSubpageUrl("https://zavod.cz/vysledky/trasy")).toBe(false);
  });

  it("detects route media links in document links", () => {
    expect(hasRouteMediaLink([{ url: "https://zavod.cz", text: "", links: ["https://zavod.cz/trasa.gpx"] }])).toBe(true);
    expect(hasRouteMediaLink([{ url: "https://zavod.cz", text: "", links: ["https://mapy.com/s/xyz"] }])).toBe(true);
    expect(hasRouteMediaLink([{ url: "https://zavod.cz", text: "", links: ["https://www.strava.com/routes/123"] }])).toBe(true);
    expect(hasRouteMediaLink([{ url: "https://zavod.cz", text: "", links: ["https://zavod.cz/propozice.pdf"] }])).toBe(false);
  });
});
