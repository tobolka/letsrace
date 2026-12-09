import { afterEach, describe, expect, it, vi } from "vitest";
import {
  parseLocalSeriesOfDownhill,
  parseLocalSeriesOfDownhillApi,
} from "@/lib/watcher/extractors/localseriesofdownhill";
import { parseBikeParadise } from "@/lib/watcher/extractors/bike-paradise";
import { parseCzEnduro, parseCzEnduroApi } from "@/lib/watcher/extractors/czenduro";
import { parseCyklomaratonTour } from "@/lib/watcher/extractors/cyklomaratontour";
import {
  enrichLetapeCzech,
  parseLetapeCzech,
  parseLetapeCzechDetail,
} from "@/lib/watcher/extractors/letapeczech";
import * as httpMod from "@/lib/watcher/http";

afterEach(() => {
  vi.restoreAllMocks();
});

const LSD_SHELL_HTML = `<!DOCTYPE html><html lang="pl"><body>
<nav><a href="/zapisy">Zapisy</a><a href="/ekipa">Ekipa</a></nav>
<a href="/zapisy">Zapisy 2027</a>
<h2>Kalendarz Zawodów</h2>
</body></html>`;

const LSD_API_JSON = JSON.stringify({
  data: [
    {
      id: 46,
      round: 0,
      name: "Kinowy festiwal rowerowy - 2B WHEEL'D 2027 - Bielsko-Biała - kino Helios",
      monthPl: "Luty",
      monthEn: "February",
      days: "5",
      endDate: "2027-02-05",
      link: "https://helios.pl/bielsko-biala/kino-helios/wydarzenie/2b-wheeld-2026-2395",
    },
    {
      id: 37,
      round: 1,
      name: "Rozpoczęcie sezonu - PKL Bike Parks - Góra Żar - Międzybrodzie Żywieckie",
      monthPl: "Kwiecień",
      monthEn: "April",
      days: "3-4",
      endDate: "2027-04-04",
      link: null,
    },
    {
      id: 39,
      round: 2,
      name: "Grupa Pingwina - Bike Park Skolnity - Wisła",
      monthPl: "Maj",
      monthEn: "May",
      days: "29-30",
      endDate: "2027-05-30",
      link: null,
    },
    {
      id: 41,
      round: 3,
      name: "PKL Bike Parks - Mosorny Groń - Zawoja",
      monthPl: "Lipiec",
      monthEn: "July",
      days: "3-4",
      endDate: null,
      link: null,
    },
    {
      id: 54,
      round: 4,
      name: "Grupa Pingwina - Bike Park Słotwiny - Krynica Zdrój",
      monthPl: "Lipiec",
      monthEn: "July",
      days: "24-25",
      endDate: "2027-07-25",
      link: null,
    },
    {
      id: 49,
      round: 5,
      name: "PKL Bike Parks - Góra Żar - AirDH - Międzybrodzie Żywieckie",
      monthPl: "Sierpień",
      monthEn: "August",
      days: "28-29",
      endDate: "2027-08-29",
      link: null,
    },
    {
      id: 50,
      round: 6,
      name: "Grupa Pingwina - Bike Park Kasina - Kasina Wielka",
      monthPl: "Wrzesień",
      monthEn: "September",
      days: "25-26",
      endDate: "2027-09-26",
      link: null,
    },
    {
      id: 52,
      round: 7,
      name: "Bike Park Soszów - Wisła",
      monthPl: "Październik",
      monthEn: "October",
      days: "9-10",
      endDate: "2027-10-10",
      link: null,
    },
  ],
});

describe("Wave 2A: localseriesofdownhill.com", () => {
  it("extracts all 7 2027 DH rounds and skips round 0 cinema festival", () => {
    const events = parseLocalSeriesOfDownhillApi(
      "https://localseriesofdownhill.com/",
      LSD_API_JSON,
      2027,
    );
    expect(events).toHaveLength(7);
    expect(events.map((e) => e.startDate)).toEqual([
      "2027-04-03",
      "2027-05-29",
      "2027-07-03",
      "2027-07-24",
      "2027-08-28",
      "2027-09-25",
      "2027-10-09",
    ]);
    expect(events[0]).toMatchObject({
      externalId: "lsd-2027-04-03-r1-miedzybrodzie-zywieckie",
      startDate: "2027-04-03",
      endDate: "2027-04-04",
      placeText: "Międzybrodzie Żywieckie",
      countryHint: "PL",
      discipline: ["dh"],
      seriesSlug: "local-series-of-downhill",
    });
    // Round 2 fixes Polish "Wisła" -> "wisla" in externalId
    expect(events[1]!.externalId).toBe("lsd-2027-05-29-r2-wisla");
    // Round 3 has endDate: null in Strapi but infers 2027 + both days
    expect(events[2]).toMatchObject({
      externalId: "lsd-2027-07-03-r3-zawoja",
      startDate: "2027-07-03",
      endDate: "2027-07-04",
      placeText: "Zawoja",
    });
  });

  it("fetches Strapi API on / and /zapisy and skips marketing pages", async () => {
    const spy = vi.spyOn(httpMod, "fetchText").mockResolvedValue({
      ok: true,
      status: 200,
      text: LSD_API_JSON,
    });

    const homeEvents = await parseLocalSeriesOfDownhill(
      "https://localseriesofdownhill.com/",
      LSD_SHELL_HTML,
    );
    expect(homeEvents).toHaveLength(7);
    expect(spy).toHaveBeenCalledTimes(1);

    const skipped = await parseLocalSeriesOfDownhill(
      "https://localseriesofdownhill.com/ekipa",
      LSD_SHELL_HTML,
    );
    expect(skipped).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

const BIKE_PARADISE_HTML = `<!DOCTYPE html><html lang="cs"><body>
<nav>
  <a href="https://bike-paradise.cz/">ZÁVOD</a>
  <a href="https://bike-paradise.cz/registrace/">REGISTRACE</a>
</nav>
<h2>MAY DIVIDE!</h2>
<p>Prvním závodem sezony 2026 byl na prvního máje MAY DIVIDE! Závod v délce 855 kilometrů s převýšením 15000metrů! Na příští rok připravujeme zase něco speciálního.</p>
<h2>BIKE PARADISE</h2>
<p>V roce 2026 se setkáme v tradičním termínu a to 22.8.2026 a hlavní, jedinou trasou bude trasa na 300km!</p>
<h2>TROJMEZÍ</h2>
<p>7.7.2027 v 8:00 budeme startovat první ročník Trojmezí! Start bude v Dolním Bousově na fotbalovém hřišti a tady bude taky po 430 kilometrech a 6100 výškových cíl.</p>
<h2>V4!</h2>
<p>Máme připraveno! 1684km přes 4 státy a 17400m výškových. Trasa je vhodnější pro gravel kola, ale nebojte, terénu je tam dost.</p>
<h2>INFORMAČNÍ PANEL PRO ZÁVODY 2027</h2>
<p>Startovné, informace :<br />
21.8.2027 BIKE PARADISE – do 30.6.2027 : 1.550,- Od 1.7.2027 : 1.950,-<br />
(Máchalův mlýn – Máchalův mlýn)<br />
21.8.2027 PŮL PARADISE –&nbsp; 1.350,-&nbsp; (Máchalův mlýn – Máchalův mlýn)<br />
1.5.2027 MAY DIVIDE do 14.4.2027 : 2.890,- (Buškovský mlýn)<br />
7.7.2027 TROJMEZÍ do 30.6.2027 : 2.150,- (Sportovní areál Dolní Bousov)<br />
1.8.2027 V4 do 15.7.2027 : 6.900,- (Náměstí T.G.M. Dolní Bousov)</p>
<p>Pro všechny naše akce jsou vypsány kategorie MUŽI a ŽENY bez věkového rozdělení.</p>
</body></html>`;

describe("Wave 2A: bike-paradise.cz", () => {
  it("extracts the 4 2027 races, merges Půl Paradise, and keeps 2026 distances isolated", () => {
    const events = parseBikeParadise("https://bike-paradise.cz/", BIKE_PARADISE_HTML);
    expect(events).toHaveLength(4);

    const byId = new Map(events.map((e) => [e.externalId, e]));

    const bp = byId.get("bike-paradise-2027-08-21-bike-paradise")!;
    expect(bp).toMatchObject({
      name: "Bike Paradise",
      startDate: "2027-08-21",
      placeText: "Máchalův mlýn, Český ráj",
      countryHint: "CZ",
      discipline: ["xcm", "gravel"],
      registrationUrl: "https://bike-paradise.cz/registrace/",
    });
    // Tiered fee deadline "do 30.6.2027 ... Od 1.7.2027" is not a registration close date
    expect(bp.registrationClosesAt).toBeUndefined();
    expect(bp.categories).toEqual([{ name: "Bike Paradise" }, { name: "Půl Paradise" }]);

    const may = byId.get("bike-paradise-2027-05-01-may-divide")!;
    expect(may).toMatchObject({
      name: "May Divide",
      startDate: "2027-05-01",
      placeText: "Buškovský mlýn, Český ráj",
      registrationClosesAt: "2027-04-14",
    });
    // 2026 May Divide 855 km must not leak into 2027
    expect(may.categories).toBeUndefined();

    const troj = byId.get("bike-paradise-2027-07-07-trojmezi")!;
    expect(troj).toMatchObject({
      name: "Trojmezí",
      startDate: "2027-07-07",
      placeText: "Sportovní areál Dolní Bousov",
      registrationClosesAt: "2027-06-30",
      categories: [{ name: "Trojmezí", distanceKm: 430, elevationM: 6100 }],
    });

    const v4 = byId.get("bike-paradise-2027-08-01-v4")!;
    expect(v4).toMatchObject({
      name: "V4",
      startDate: "2027-08-01",
      placeText: "Náměstí T.G.M. Dolní Bousov",
      discipline: ["gravel", "xcm"],
      registrationClosesAt: "2027-07-15",
      categories: [{ name: "V4", distanceKm: 1684, elevationM: 17400 }],
    });
  });
});

const CZENDURO_API_JSON = JSON.stringify({
  races: [
    {
      id: "74998f4c-710b-49fe-897b-3ae758b00bd5",
      name: "Trutnov Trails",
      slug: "fresh-enduro-trutnov-trails-2026",
      type: "BIKE",
      status: "published",
      organizer: { id: "org-1", name: "Fresh Enduro", slug: "fresh-enduro" },
      location: "Trutnov Trails, Trutnov",
      dateStart: "2026-05-01T08:15:00.000Z",
      dateEnd: "2026-05-02T16:00:00.000Z",
      registrationOpen: "2026-02-18T11:00:00.000Z",
      registrationClose: "2026-04-20T21:59:59.000Z",
      lateRegistrationClose: "2026-04-26T21:59:59.000Z",
      categories: [
        { name: "Juniorky", minAge: 11, maxAge: 17 },
        { name: "Muži", minAge: 18, maxAge: 39 },
        { name: "E-Bike", minAge: null, maxAge: null },
      ],
    },
    {
      id: "12bd21bb-2cb7-4780-bf43-2577d81005df",
      name: "E-Enduro Trutnov Trails",
      slug: "fresh-e-enduro-trutnov-trails-2026",
      type: "BIKE",
      status: "cancelled",
      organizer: { id: "org-1", name: "Fresh Enduro", slug: "fresh-enduro" },
      location: "Trutnov Trails, Trutnov",
      dateStart: "2026-07-11T08:15:00.000Z",
      dateEnd: "2026-07-11T16:00:00.000Z",
      categories: [{ name: "Ženy", minAge: 18, maxAge: null }],
    },
    {
      id: "5937be93-af5c-4860-a833-e38fd6105664",
      name: "Enduro Děčín",
      slug: "fresh-enduro-decin-2026",
      type: "BIKE",
      status: "published",
      organizer: { id: "org-1", name: "Fresh Enduro", slug: "fresh-enduro" },
      location: "Děčín",
      dateStart: "2026-09-12T08:15:00.000Z",
      dateEnd: "2026-09-13T16:00:00.000Z",
    },
    {
      id: "moto-1",
      name: "Motocross Enduromania",
      slug: "moto-enduro-2026",
      type: "MOTORCYCLE",
      status: "published",
      location: "Most",
      dateStart: "2026-08-10T08:00:00.000Z",
    },
    {
      id: "draft-1",
      name: "Hidden Draft",
      slug: "draft-2027",
      type: "BIKE",
      status: "draft",
      location: "Trutnov",
      dateStart: "2027-05-01T08:00:00.000Z",
    },
  ],
});

describe("Wave 2A: czenduro.cz", () => {
  it("parses bike enduro races, preserves cancelled status, converts Prague TZ, and filters non-bike/draft", () => {
    const events = parseCzEnduroApi("https://czenduro.cz/races/bikes", CZENDURO_API_JSON);
    expect(events).toHaveLength(3);

    expect(events[0]).toMatchObject({
      externalId: "czenduro-2026-05-01-fresh-enduro-trutnov-trails-2026",
      name: "Fresh Enduro — Trutnov Trails",
      startDate: "2026-05-01",
      endDate: "2026-05-02",
      placeText: "Trutnov Trails, Trutnov",
      countryHint: "CZ",
      discipline: ["enduro"],
      seriesName: "Fresh Enduro",
      seriesSlug: "fresh-enduro",
      registrationOpensAt: "2026-02-18",
      registrationClosesAt: "2026-04-26",
      websiteUrl: "https://czenduro.cz/races/74998f4c-710b-49fe-897b-3ae758b00bd5",
    });
    expect(events[0]!.categories).toEqual([
      { name: "Juniorky", ageMin: 11, ageMax: 17, gender: "F", audience: "youth" },
      { name: "Muži", ageMin: 18, ageMax: 39, gender: "M", audience: "adults" },
      { name: "E-Bike" },
    ]);

    expect(events[1]).toMatchObject({
      externalId: "czenduro-2026-07-11-fresh-e-enduro-trutnov-trails-2026",
      status: "cancelled",
      startDate: "2026-07-11",
    });
    expect(events[1]!.endDate).toBeUndefined();

    expect(events[2]).toMatchObject({
      externalId: "czenduro-2026-09-12-fresh-enduro-decin-2026",
      name: "Fresh Enduro — Enduro Děčín",
      startDate: "2026-09-12",
      endDate: "2026-09-13",
      placeText: "Děčín",
    });
  });

  it("handles /races/bikes and /en/races/bikes and skips /races/motorcycles", async () => {
    const spy = vi.spyOn(httpMod, "fetchText").mockResolvedValue({
      ok: true,
      status: 200,
      text: CZENDURO_API_JSON,
    });

    const bikeEvents = await parseCzEnduro(
      "https://czenduro.cz/en/races/bikes",
      "<html><body><p>Loading...</p></body></html>",
    );
    expect(bikeEvents).toHaveLength(3);
    expect(spy).toHaveBeenCalledTimes(1);

    const motoEvents = await parseCzEnduro(
      "https://czenduro.cz/races/motorcycles",
      "<html><body><p>Loading...</p></body></html>",
    );
    expect(motoEvents).toEqual([]);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

const CYKLOMARATON_HTML = `<!DOCTYPE html><html lang="cs"><body>
<nav>
  <a href="https://cyklomaratontour.cz/informace/dulezite-informace/pravidla-zavodu.html">PRAVIDLA</a>
  <a href="https://eventreg.cz/vysledky-zavody.html">VÝSLEDKY</a>
</nav>
<section class="cmz-hero">
  <h1 class="cmz-hero-title">CYKLOMARATON HRADEC KRÁLOVÉ</h1>
  <ul class="cmz-facts">
    <li>Neděle 30. května 2027</li>
    <li class="cmz-fact-place">Hradec Králové</li>
  </ul>
  <div class="cmz-hero-btns">
    <a href="https://www.eventreg.cz">Registrace</a>
  </div>
</section>
<section id="propozice">
  <p>DECATHLON CYKLOMARATON Hradec Králové 30 km krátký závod + Gravel NN Kids Race MTB - dětské závody</p>
  <p>Online registrace - jen do 27.5.2027 do 18:00 nebo do naplnění limitu 1000</p>
  <p>Decathlon Cyklomaraton 60 km | Decathlon Cyklomaraton 30 km | NN Kids race</p>
  <div class="cmz-about">
    <h4>DECATHLON CYKLOMARATON HRADEC KRÁLOVÉ</h4>
    <table class="propozice"><tbody>
      <tr><th>Datum</th><td>&nbsp;</td><td><strong>30. 5. 2027</strong></td></tr>
      <tr><th>Místo</th><td>&nbsp;</td><td><strong>Malšovická Aréna</strong></td></tr>
      <tr><th>Místo prezentace</th><td>&nbsp;</td><td><strong>Hradec Králové</strong></td></tr>
    </tbody></table>
  </div>
</section>
</body></html>`;

describe("Wave 2A: cyklomaratontour.cz", () => {
  it("extracts Decathlon Cyklomaraton Hradec Králové 2027 with registration URL and categories", () => {
    const events = parseCyklomaratonTour("https://www.cyklomaratontour.cz/", CYKLOMARATON_HTML);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      externalId: "cyklomaratontour-2027-05-30-decathlon-cyklomaraton-hradec-kralove",
      name: "Decathlon Cyklomaraton Hradec Králové",
      startDate: "2027-05-30",
      placeText: "Malšovická Aréna, Hradec Králové",
      countryHint: "CZ",
      discipline: ["xcm", "gravel"],
      audience: "mixed",
      registrationUrl: "https://www.eventreg.cz/",
      regulationsUrl:
        "https://cyklomaratontour.cz/informace/dulezite-informace/pravidla-zavodu.html",
      registrationClosesAt: "2027-05-27",
      seriesSlug: "cyklomaraton",
    });
    expect(events[0]!.categories).toEqual([
      { name: "Cyklomaraton 60 km", distanceKm: 60, audience: "adults" },
      { name: "Cyklomaraton 30 km", distanceKm: 30, audience: "adults" },
      { name: "Gravel 30 km", distanceKm: 30, audience: "adults" },
      { name: "NN Kids Race", ageMin: 2, ageMax: 14, audience: "kids" },
    ]);
  });

  it("falls back to Czech month names in .cmz-facts when propozice table is absent", () => {
    const html = `<html><body>
      <h1 class="cmz-hero-title">CYKLOMARATON HRADEC KRÁLOVÉ</h1>
      <ul class="cmz-facts">
        <li>Neděle 30. května 2027</li>
        <li class="cmz-fact-place">Hradec Králové</li>
      </ul>
    </body></html>`;
    const events = parseCyklomaratonTour("https://www.cyklomaratontour.cz/", html);
    expect(events).toHaveLength(1);
    expect(events[0]!.startDate).toBe("2027-05-30");
    expect(events[0]!.placeText).toBe("Hradec Králové");
  });
});

const LETAPE_HOME_HTML = `<!DOCTYPE html><html lang="cs"><body>
<div class="hero">
  <h1>L'Etape Czech Republic by Tour de France</h1>
  <h2><br>8. 5. 2027 | PARDUBICE<br>19. 6. 2027 | Praha<br>28. 9. 2027 | Prachatice</h2>
  <a href="https://www.letapeczech.cz/registrace/krok1/">Registrace do závodu</a>
</div>
<div class="row card-grid-tiles">
  <div class="col">
    <a class="card card-primary text-center" href="https://www.letapeczech.cz/l-etape-pardubice-by-tour-de-france-2027/">
      <div class="card-body"><h3 class="card-title">L'Etape Pardubice by Tour de France 8.5. 2027</h3></div>
    </a>
  </div>
  <div class="col">
    <a class="card card-primary text-center" href="https://www.letapeczech.cz/l-etape-praha-by-tour-de-france-2027/">
      <div class="card-body"><h3 class="card-title">L'ETAPE PRAHA BY TOUR DE FRANCE 19.6. 2027</h3></div>
    </a>
  </div>
  <div class="col">
    <a class="card card-primary text-center" href="https://www.letapeczech.cz/l-etape-prachatice-by-tour-de-france-2027/">
      <div class="card-body"><h3 class="card-title">L'Etape Prachatice by Tour de France 28.9. 2027</h3></div>
    </a>
  </div>
</div>
</body></html>`;

describe("Wave 2A: letapeczech.cz", () => {
  it("extracts all 3 2027 stages from homepage cards", () => {
    const events = parseLetapeCzech("https://www.letapeczech.cz/", LETAPE_HOME_HTML);
    expect(events).toHaveLength(3);
    expect(events).toEqual([
      expect.objectContaining({
        externalId: "letape-cz-2027-05-08-pardubice",
        name: "L'Etape Pardubice by Tour de France",
        startDate: "2027-05-08",
        placeText: "Pardubice",
        countryHint: "CZ",
        discipline: ["gran_fondo"],
        websiteUrl: "https://www.letapeczech.cz/l-etape-pardubice-by-tour-de-france-2027/",
        registrationUrl: "https://www.letapeczech.cz/registrace/krok1/",
      }),
      expect.objectContaining({
        externalId: "letape-cz-2027-06-19-praha",
        name: "L'Etape Praha by Tour de France",
        startDate: "2027-06-19",
        placeText: "Praha",
        websiteUrl: "https://www.letapeczech.cz/l-etape-praha-by-tour-de-france-2027/",
      }),
      expect.objectContaining({
        externalId: "letape-cz-2027-09-28-prachatice",
        name: "L'Etape Prachatice by Tour de France",
        startDate: "2027-09-28",
        placeText: "Prachatice",
        websiteUrl: "https://www.letapeczech.cz/l-etape-prachatice-by-tour-de-france-2027/",
      }),
    ]);
  });

  it("falls back to hero schedule lines when stage cards are absent", () => {
    const heroOnly = `<html><body><div class="hero">
      <h2>8. 5. 2027 | PARDUBICE<br>19. 6. 2027 | Praha<br>28. 9. 2027 | Prachatice</h2>
    </div></body></html>`;
    const events = parseLetapeCzech("https://www.letapeczech.cz/", heroOnly);
    expect(events).toHaveLength(3);
    expect(events.map((e) => e.startDate)).toEqual(["2027-05-08", "2027-06-19", "2027-09-28"]);
  });

  it("parses Prachatice mountain time trial detail page and enriches discipline", async () => {
    const prachaticeHtml = `<html><body>
      <p>28. září 2027 | Individuální časovka 18 KM | +631 M | 500 závodníků</p>
      <p>Horská časovka umí zamíchat celkovým pořadím.</p>
    </body></html>`;
    const pardubiceHtml = `<html><body>
      <p>Krátká trasa (66 km) – 920 závodníků. Dlouhá trasa (110 km) – 1 840 závodníků.</p>
    </body></html>`;

    expect(parseLetapeCzechDetail(prachaticeHtml)).toEqual({
      discipline: ["tt", "hill_climb", "gran_fondo"],
      categories: [{ name: "Horská časovka", distanceKm: 18, elevationM: 631 }],
    });
    expect(parseLetapeCzechDetail(pardubiceHtml)).toEqual({
      categories: [
        { name: "Krátká trasa (66 km)", distanceKm: 66 },
        { name: "Dlouhá trasa (110 km)", distanceKm: 110 },
      ],
    });

    vi.spyOn(httpMod, "fetchText").mockImplementation(async (u) => ({
      ok: true,
      status: 200,
      text: u.includes("prachatice")
        ? prachaticeHtml
        : u.includes("pardubice")
          ? pardubiceHtml
          : "<html><body></body></html>",
    }));

    const base = parseLetapeCzech("https://www.letapeczech.cz/", LETAPE_HOME_HTML);
    const enriched = await enrichLetapeCzech(base);
    expect(enriched[0]!.categories).toHaveLength(2);
    expect(enriched[2]!.discipline).toEqual(["tt", "hill_climb", "gran_fondo"]);
  });
});
