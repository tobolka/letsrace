import { describe, expect, it } from "vitest";
import {
  extractRouteLinksFromHtml,
  extractRouteSubpageLinks,
  isGpxFileUrl,
  mergeRouteLinksIntoRoutes,
  normalizeRouteMapUrl,
  type ExtractedRouteLink,
  type RouteItem,
} from "@/lib/catalog/route-links";

describe("isGpxFileUrl", () => {
  it("accepts direct GPX/KML/KMZ/FIT file URLs", () => {
    expect(isGpxFileUrl("https://race.cz/files/trasa-2027.gpx")).toBe(true);
    expect(isGpxFileUrl("https://race.cz/wp-content/uploads/route.kml?v=2")).toBe(true);
    expect(isGpxFileUrl("https://race.cz/tracks/course.kmz")).toBe(true);
    expect(isGpxFileUrl("https://race.cz/tracks/course.fit")).toBe(true);
  });

  it("accepts GPX links passed via query parameters", () => {
    expect(isGpxFileUrl("https://race.cz/download.php?file=dlouha_65km.gpx")).toBe(true);
    expect(isGpxFileUrl("https://race.cz/?download=/media/trasa.gpx")).toBe(true);
  });

  it("accepts WordPress/CMS download paths containing gpx when download is indicated", () => {
    expect(isGpxFileUrl("https://race.sk/subor/trasa-50km-gpx/", "Stiahnuť GPX")).toBe(true);
    expect(isGpxFileUrl("https://race.cz/download/trasa-gpx/")).toBe(true);
    expect(isGpxFileUrl("https://race.pl/trasy-gpx/", "Pobierz GPX")).toBe(true);
    expect(isGpxFileUrl("https://race.de/strecke-gpx/", "GPX herunterladen")).toBe(true);
    expect(isGpxFileUrl("https://race.it/percorso-gpx/", "Scarica traccia")).toBe(true);
  });

  it("rejects info pages, map viewers, PDFs, images, login, and non-HTTP URLs", () => {
    expect(isGpxFileUrl("https://race.cz/trasy-gpx/", "Trasy a GPX")).toBe(false);
    expect(isGpxFileUrl("https://ridewithgps.com/routes/12345")).toBe(false);
    expect(isGpxFileUrl("https://www.komoot.com/tour/12345")).toBe(false);
    expect(isGpxFileUrl("https://race.cz/propozice.pdf")).toBe(false);
    expect(isGpxFileUrl("https://race.cz/trasa.gpx.pdf")).toBe(false);
    expect(isGpxFileUrl("https://race.cz/gpx-mapa.jpg")).toBe(false);
    expect(isGpxFileUrl("https://race.cz/wp-login.php?redirect=trasa.gpx")).toBe(false);
    expect(isGpxFileUrl("mailto:info@race.cz?subject=gpx")).toBe(false);
    expect(isGpxFileUrl("javascript:void(0)")).toBe(false);
    expect(isGpxFileUrl("#gpx")).toBe(false);
  });
});

describe("normalizeRouteMapUrl", () => {
  it("normalizes Mapy.cz and Mapy.com route URLs and drops bare homepages", () => {
    expect(normalizeRouteMapUrl("https://mapy.cz/s/kebabotepa")).toBe("https://mapy.cz/s/kebabotepa");
    expect(normalizeRouteMapUrl("https://mapy.com/s/kebabotepa")).toBe("https://mapy.com/s/kebabotepa");
    expect(normalizeRouteMapUrl("https://frame.mapy.cz/s/kebabotepa")).toBe("https://mapy.cz/s/kebabotepa");
    expect(normalizeRouteMapUrl("https://mapy.com/en/turisticka?planovani-trasy&rc=123&frame=1&utm_source=web")).toBe(
      "https://mapy.com/en/turisticka?planovani-trasy=&rc=123",
    );
    expect(normalizeRouteMapUrl("https://mapy.cz/planovani-trasy?mrp=%7B%22c%22%3A121%7D&rc=123")).toBe(
      "https://mapy.cz/planovani-trasy?mrp=%7B%22c%22%3A121%7D&rc=123",
    );
    // Reject single-place venue/POI pins and bare map homepages
    expect(normalizeRouteMapUrl("https://en.mapy.cz/zakladni?source=firm&id=12996901&x=16.4&y=48.8&z=17")).toBeNull();
    expect(normalizeRouteMapUrl("https://mapy.cz/zakladni?x=14.4&y=50.0&z=13")).toBeNull();
    expect(normalizeRouteMapUrl("https://mapy.cz/")).toBeNull();
    expect(normalizeRouteMapUrl("https://mapy.cz/zakladni")).toBeNull();
  });

  it("normalizes Komoot tours/collections and strips /embed suffix", () => {
    expect(normalizeRouteMapUrl("https://www.komoot.com/tour/123456789/embed?profile=1")).toBe(
      "https://www.komoot.com/tour/123456789",
    );
    expect(normalizeRouteMapUrl("https://www.komoot.de/de-de/tour/987654/embed?share_token=tok123&hm=1")).toBe(
      "https://www.komoot.de/de-de/tour/987654?share_token=tok123",
    );
    expect(normalizeRouteMapUrl("https://www.komoot.com/collection/123456/-race")).toBe(
      "https://www.komoot.com/collection/123456/-race",
    );
    expect(normalizeRouteMapUrl("https://www.komoot.com/user/12345")).toBeNull();
  });

  it("normalizes RideWithGPS routes, trips, events and converts embed URLs", () => {
    expect(normalizeRouteMapUrl("https://ridewithgps.com/embeds?type=route&id=12345&sampleGraph=true")).toBe(
      "https://ridewithgps.com/routes/12345",
    );
    expect(normalizeRouteMapUrl("https://ridewithgps.com/embeds?type=trip&id=67890")).toBe(
      "https://ridewithgps.com/trips/67890",
    );
    expect(normalizeRouteMapUrl("https://ridewithgps.com/routes/12345/embed")).toBe(
      "https://ridewithgps.com/routes/12345",
    );
    expect(normalizeRouteMapUrl("https://ridewithgps.com/events/555")).toBe(
      "https://ridewithgps.com/events/555",
    );
    expect(normalizeRouteMapUrl("https://ridewithgps.com/clubs/42")).toBeNull();
  });

  it("accepts Strava routes/segments only and rejects profiles/clubs/login", () => {
    expect(normalizeRouteMapUrl("https://www.strava.com/routes/3216549870")).toBe(
      "https://www.strava.com/routes/3216549870",
    );
    expect(normalizeRouteMapUrl("https://strava.com/segments/123456")).toBe(
      "https://www.strava.com/segments/123456",
    );
    expect(normalizeRouteMapUrl("https://www.strava.com/athletes/12345")).toBeNull();
    expect(normalizeRouteMapUrl("https://www.strava.com/clubs/my-club")).toBeNull();
    expect(normalizeRouteMapUrl("https://www.strava.com/login")).toBeNull();
  });

  it("supports Garmin, Bikemap, AllTrails, Outdooractive, Plotaroute, Cykloserver, Wikiloc, Trailforks, and direct tools", () => {
    expect(normalizeRouteMapUrl("https://connect.garmin.com/modern/course/12345678")).toBe(
      "https://connect.garmin.com/modern/course/12345678",
    );
    expect(normalizeRouteMapUrl("https://connect.garmin.com/app/course/998877")).toBe(
      "https://connect.garmin.com/app/course/998877",
    );
    expect(normalizeRouteMapUrl("https://www.bikemap.net/en/r/1234567/")).toBe(
      "https://www.bikemap.net/en/r/1234567",
    );
    expect(normalizeRouteMapUrl("https://www.alltrails.com/explore/map/test-route-123")).toBe(
      "https://www.alltrails.com/explore/map/test-route-123",
    );
    expect(normalizeRouteMapUrl("https://www.outdooractive.com/de/route/mtb/12345678/")).toBe(
      "https://www.outdooractive.com/de/route/mtb/12345678",
    );
    expect(normalizeRouteMapUrl("https://www.plotaroute.com/route/123456")).toBe(
      "https://www.plotaroute.com/route/123456",
    );
    expect(normalizeRouteMapUrl("https://www.cykloserver.cz/f/abc123/")).toBe(
      "https://www.cykloserver.cz/f/abc123",
    );
    expect(normalizeRouteMapUrl("https://www.cykloserver.cz/cykloatlas/#pos=50.0,14.4,12")).toBe(
      "https://www.cykloserver.cz/cykloatlas#pos=50.0,14.4,12",
    );
    expect(normalizeRouteMapUrl("https://www.wikiloc.com/mountain-biking-trails/race-123")).toBe(
      "https://www.wikiloc.com/mountain-biking-trails/race-123",
    );
    expect(normalizeRouteMapUrl("https://www.trailforks.com/route/enduro-stage/")).toBe(
      "https://www.trailforks.com/route/enduro-stage",
    );
    expect(normalizeRouteMapUrl("https://gpx.studio/?state=abc")).toBe("https://gpx.studio/?state=abc");
    expect(normalizeRouteMapUrl("https://brouter.de/brouter-web/#map=12/50.0/14.4")).toBe(
      "https://brouter.de/brouter-web#map=12/50.0/14.4",
    );
    expect(normalizeRouteMapUrl("https://nakarte.me/#m=12/50.0/14.4")).toBe(
      "https://nakarte.me/#m=12/50.0/14.4",
    );
    expect(normalizeRouteMapUrl("https://veloplanner.com/routes/abc")).toBe(
      "https://veloplanner.com/routes/abc",
    );
    expect(normalizeRouteMapUrl("https://gpx.studio/")).toBeNull();
  });

  it("allows Google My Maps (/maps/d/...) and rejects generic venue pins", () => {
    expect(normalizeRouteMapUrl("https://www.google.com/maps/d/embed?mid=1abcXYZ")).toBe(
      "https://www.google.com/maps/d/viewer?mid=1abcXYZ",
    );
    expect(normalizeRouteMapUrl("https://www.google.com/maps/d/u/0/viewer?mid=1abcXYZ")).toBe(
      "https://www.google.com/maps/d/u/0/viewer?mid=1abcXYZ",
    );
    expect(normalizeRouteMapUrl("https://www.google.com/maps/search/?api=1&query=50.0,14.4")).toBeNull();
    expect(normalizeRouteMapUrl("https://maps.google.com/?q=50.0,14.4")).toBeNull();
    expect(normalizeRouteMapUrl("https://maps.app.goo.gl/xyz123")).toBeNull();
  });
});

describe("extractRouteSubpageLinks", () => {
  it("inspects nav/header/footer, ranks current year & route keywords first, and filters non-route or old links", () => {
    const html = `
      <html>
        <header>
          <nav>
            <a href="/kontakt">Kontakt</a>
            <a href="/trasy-2025">Trasy 2025</a>
            <a href="/mapa-arealu">Mapa areálu</a>
            <a href="/trasy-2027">Trasy 2027</a>
            <a href="/propozice/gpx">Stáhnout GPX tratí</a>
            <a href="/trasy.pdf">Propozice PDF</a>
            <a href="https://other.cz/trasy">Jiný web</a>
          </nav>
        </header>
        <main>
          <a href="/vysledky/trasy">Výsledky</a>
          <a href="/galerie/trasa">Fotogalerie</a>
          <a href="/archiv/2024/trasy">Archiv</a>
          <a href="/strecke">Strecke</a>
          <a href="/parcours">Parcours</a>
          <a href="/percorso">Percorso</a>
        </main>
        <footer>
          <a href="/gdpr">Ochrana osobních údajů</a>
          <a href="/eshop">E-shop</a>
        </footer>
      </html>
    `;

    const links = extractRouteSubpageLinks(html, "https://www.myrace.cz/", 2027);
    expect(links.length).toBeLessThanOrEqual(4);
    expect(links[0]).toBe("https://www.myrace.cz/trasy-2027");
    expect(links).toContain("https://www.myrace.cz/propozice/gpx");
    expect(links).not.toContain("https://www.myrace.cz/trasy-2025");
    expect(links).not.toContain("https://www.myrace.cz/trasy.pdf");
    expect(links).not.toContain("https://other.cz/trasy");
    expect(links).not.toContain("https://www.myrace.cz/vysledky/trasy");
    expect(links).not.toContain("https://www.myrace.cz/galerie/trasa");
    expect(links).not.toContain("https://www.myrace.cz/archiv/2024/trasy");
    expect(links).not.toContain("https://www.myrace.cz/kontakt");
  });
});

describe("extractRouteLinksFromHtml", () => {
  it("extracts GPX downloads and map links across Czech, German, Polish, and English patterns", () => {
    const html = `
      <html>
        <head><title>Krakonošův cyklomaraton 2027</title></head>
        <body>
          <h1>Krakonošův cyklomaraton 2027</h1>
          <table>
            <tr>
              <td>Dlouhá trasa A</td>
              <td>115 km / 2150 m</td>
              <td><a href="/files/dlouha-2027.gpx">Stáhnout GPX</a></td>
              <td><a href="https://mapy.cz/s/dlouha27">Mapa</a></td>
            </tr>
            <tr>
              <td>Krátká trasa B (28,2 km, převýšení 640 hm)</td>
              <td><a href="/subor/kratka-gpx/">Stiahnuť GPX</a></td>
              <td><a href="https://www.strava.com/routes/99887766">Strava</a></td>
            </tr>
            <tr>
              <td>Stará trasa 2024</td>
              <td><a href="/files/trasa-2024.gpx">GPX 2024</a></td>
            </tr>
          </table>
          <div class="route-card">
            <h3>Gravel Strecke 75 km</h3>
            <p>Höhenmeter 1450 m</p>
            <iframe src="https://www.komoot.de/de-de/tour/55443322/embed?profile=1"></iframe>
          </div>
          <div class="route-card">
            <h4>Wyścig główny 60 km</h4>
            <iframe data-src="https://ridewithgps.com/embeds?type=route&id=778899&sampleGraph=true"></iframe>
          </div>
        </body>
      </html>
    `;

    const links = extractRouteLinksFromHtml(html, "https://www.krakonos.cz/trasy", 2027);
    expect(links).toHaveLength(6);

    const gpxA = links.find((l) => l.url === "https://www.krakonos.cz/files/dlouha-2027.gpx");
    expect(gpxA).toMatchObject({
      kind: "gpx",
      label: "Dlouhá trasa A",
      distanceKm: 115,
      elevationM: 2150,
      confirmedEdition: true,
      sourceUrl: "https://www.krakonos.cz/trasy",
    });
    expect(gpxA!.quote.length).toBeGreaterThanOrEqual(8);

    const mapA = links.find((l) => l.url === "https://mapy.cz/s/dlouha27");
    expect(mapA).toMatchObject({
      kind: "map",
      label: "Dlouhá trasa A",
      distanceKm: 115,
      elevationM: 2150,
      confirmedEdition: true,
    });

    const gpxB = links.find((l) => l.url === "https://www.krakonos.cz/subor/kratka-gpx/");
    expect(gpxB).toMatchObject({
      kind: "gpx",
      distanceKm: 28.2,
      elevationM: 640,
    });

    const mapKomoot = links.find((l) => l.url === "https://www.komoot.de/de-de/tour/55443322");
    expect(mapKomoot).toMatchObject({
      kind: "map",
      label: "Gravel Strecke 75 km",
      distanceKm: 75,
      elevationM: 1450,
    });

    const mapRwgps = links.find((l) => l.url === "https://ridewithgps.com/routes/778899");
    expect(mapRwgps).toMatchObject({
      kind: "map",
      label: "Wyścig główny 60 km",
      distanceKm: 60,
    });

    // Old 2024 route must be filtered out
    expect(links.some((l) => l.url.includes("2024"))).toBe(false);
  });

  it("rejects robot-check pages", () => {
    const html = `<html><title>Just a moment...</title><body>Checking your browser before accessing...</body></html>`;
    expect(extractRouteLinksFromHtml(html, "https://race.cz/", 2027)).toEqual([]);
  });

  it("rejects Mapy.cz parking/venue pins and avoids bare elevation labels", () => {
    const html = `
      <html>
        <head><title>Prima CUP 2027</title></head>
        <body>
          <div>
            <p>Délka 65 km, převýšení <strong>430 m</strong> · <a href="https://mapy.cz/s/homehezaho">Mapa trasy</a></p>
            <p>K parkování doporučujeme <a href="https://mapy.cz/s/bapacesene">Parkoviště Stříbrný rybník</a>.</p>
            <p>Start a cíl je na <a href="https://mapy.cz/s/donololugo">Stříbrném rybníku</a>.</p>
          </div>
        </body>
      </html>
    `;
    const links = extractRouteLinksFromHtml(html, "https://www.iprimacup.cz/27-hk/", 2027);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      kind: "map",
      url: "https://mapy.cz/s/homehezaho",
      distanceKm: 65,
      elevationM: 430,
      confirmedEdition: true,
    });
    expect(links[0]!.label).not.toBe("430 m");
  });

  it("propagates parentConfirmsEdition to undated route subpages unless subpage names an earlier year", () => {
    const undatedSub = `<html><body><h1>Trasy závodu</h1><p>Dlouhá 55 km <a href="/dlouha.gpx">Stáhnout GPX</a></p></body></html>`;
    const confirmed = extractRouteLinksFromHtml(undatedSub, "https://race.cz/trasy", 2027, { parentConfirmsEdition: true });
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0]!.confirmedEdition).toBe(true);

    const staleSub = `<html><head><title>Trasy 2024</title></head><body><h1>Trasy 2024</h1><p>55 km <a href="/dlouha.gpx">GPX</a></p></body></html>`;
    expect(extractRouteLinksFromHtml(staleSub, "https://race.cz/trasy", 2027, { parentConfirmsEdition: true })).toEqual([]);
  });

  it("never produces a raw URL as label", () => {
    const html = `<html><body><p>Trasa: <a href="https://mapy.cz/s/abc">https://mapy.cz/s/abc</a></p></body></html>`;
    const links = extractRouteLinksFromHtml(html, "https://race.cz/", 2027);
    expect(links).toHaveLength(1);
    expect(links[0]!.label).not.toMatch(/^https?:\/\//);
  });
});

describe("mergeRouteLinksIntoRoutes", () => {
  const checkedAt = "2027-03-01T10:00:00.000Z";

  it("attaches GPX and map links to existing routes by distance without overwriting existing fields", () => {
    const existing: RouteItem[] = [
      {
        name: "Trasa A",
        distanceKm: 60,
        elevationM: 1400,
        surface: "MTB",
        gpxUrl: "https://race.cz/original-a.gpx",
        sourceQuote: "Original quote A",
        sourceUrl: "https://race.cz/propozice",
        checkedAt: "2027-02-01T00:00:00.000Z",
      },
      {
        name: "Trasa B",
        distanceKm: 30,
        elevationM: 600,
      },
    ];

    const extracted: ExtractedRouteLink[] = [
      {
        kind: "gpx",
        url: "https://race.cz/new-a.gpx",
        label: "Trasa A 60 km",
        distanceKm: 60.5,
        quote: "Trasa A 60 km — Stáhnout GPX",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
      {
        kind: "map",
        url: "https://mapy.cz/s/trasaA",
        label: "Trasa A 60 km",
        distanceKm: 60,
        quote: "Trasa A 60 km — Mapa na Mapy.cz",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
      {
        kind: "gpx",
        url: "https://race.cz/b.gpx",
        label: "Krátká 30 km",
        distanceKm: 30,
        quote: "Krátká 30 km — GPX",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
    ];

    const merged = mergeRouteLinksIntoRoutes(existing, extracted, {
      editionYear: 2027,
      checkedAt,
    });

    expect(merged).not.toBeNull();
    expect(merged!.status).toBe("current");
    expect(merged!.routes).toHaveLength(2);
    // Must NOT overwrite existing gpxUrl or other fields on Trasa A
    expect(merged!.routes[0]).toMatchObject({
      name: "Trasa A",
      distanceKm: 60,
      elevationM: 1400,
      surface: "MTB",
      gpxUrl: "https://race.cz/original-a.gpx",
      mapUrl: "https://mapy.cz/s/trasaA",
      sourceQuote: "Original quote A",
    });
    // Must attach b.gpx to Trasa B
    expect(merged!.routes[1]).toMatchObject({
      name: "Trasa B",
      distanceKm: 30,
      elevationM: 600,
      gpxUrl: "https://race.cz/b.gpx",
    });
  });

  it("attaches via single-route shortcut when compatible, and creates new route when distance conflicts", () => {
    const existing: RouteItem[] = [{ name: "Hlavní závod", distanceKm: 50 }];
    const singleExtracted: ExtractedRouteLink[] = [
      {
        kind: "gpx",
        url: "https://race.cz/main.gpx",
        label: "Trasa závodu",
        quote: "Trasa závodu GPX ke stažení",
        sourceUrl: "https://race.cz/trasa",
        confirmedEdition: false,
      },
      {
        kind: "map",
        url: "https://www.strava.com/routes/12345",
        label: "Trasa závodu",
        quote: "Trasa závodu na Stravě",
        sourceUrl: "https://race.cz/trasa",
        confirmedEdition: false,
      },
    ];

    const merged = mergeRouteLinksIntoRoutes(existing, singleExtracted, {
      editionYear: 2027,
      checkedAt,
      existingStatus: "current",
    });
    expect(merged).not.toBeNull();
    expect(merged!.status).toBe("current");
    expect(merged!.routes).toHaveLength(1);
    expect(merged!.routes[0]).toMatchObject({
      name: "Hlavní závod",
      distanceKm: 50,
      gpxUrl: "https://race.cz/main.gpx",
      mapUrl: "https://www.strava.com/routes/12345",
    });

    // Without confirmed edition or existing current routes, unconfirmed links are skipped
    expect(mergeRouteLinksIntoRoutes(undefined, singleExtracted, { editionYear: 2027, checkedAt })).toBeNull();

    // Conflicting distance should NOT attach to the 50 km route
    const conflictExtracted: ExtractedRouteLink[] = [
      {
        kind: "gpx",
        url: "https://race.cz/kids.gpx",
        label: "Dětská 10 km",
        distanceKm: 10,
        quote: "Dětská 10 km GPX",
        sourceUrl: "https://race.cz/trasa",
        confirmedEdition: true,
      },
    ];
    const conflictMerged = mergeRouteLinksIntoRoutes(existing, conflictExtracted, {
      editionYear: 2027,
      checkedAt,
    });
    expect(conflictMerged!.routes).toHaveLength(2);
    expect(conflictMerged!.routes[0]!.gpxUrl).toBeUndefined();
    expect(conflictMerged!.routes[1]).toMatchObject({
      name: "Dětská 10 km",
      distanceKm: 10,
      gpxUrl: "https://race.cz/kids.gpx",
    });
  });

  it("pairs unmatched GPX and map links sharing distance or name into one new route item", () => {
    const extracted: ExtractedRouteLink[] = [
      {
        kind: "gpx",
        url: "https://race.cz/gravel.gpx",
        label: "Gravel 75 km",
        distanceKm: 75,
        elevationM: 1200,
        quote: "Gravel 75 km GPX",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
      {
        kind: "map",
        url: "https://www.komoot.com/tour/777",
        label: "Trasa 75 km",
        distanceKm: 75,
        quote: "Gravel 75 km Komoot",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
    ];

    const merged = mergeRouteLinksIntoRoutes(undefined, extracted, {
      editionYear: 2027,
      checkedAt,
    });
    expect(merged).not.toBeNull();
    expect(merged!.routes).toHaveLength(1);
    expect(merged!.routes[0]).toMatchObject({
      distanceKm: 75,
      elevationM: 1200,
      gpxUrl: "https://race.cz/gravel.gpx",
      mapUrl: "https://www.komoot.com/tour/777",
    });
  });

  it("returns null when no new GPX or map link is added", () => {
    const existing: RouteItem[] = [
      { name: "Trasa A", distanceKm: 50, gpxUrl: "https://race.cz/a.gpx" },
    ];
    const extracted: ExtractedRouteLink[] = [
      {
        kind: "gpx",
        url: "https://race.cz/a.gpx",
        label: "Trasa A",
        distanceKm: 50,
        quote: "Trasa A 50 km GPX",
        sourceUrl: "https://race.cz/trasy",
        confirmedEdition: true,
      },
    ];
    expect(mergeRouteLinksIntoRoutes(existing, extracted, { editionYear: 2027, checkedAt })).toBeNull();
  });
});
