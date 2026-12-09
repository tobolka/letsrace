import { describe, expect, it, vi, afterEach } from "vitest";
import { parseBlinduro, parseBlinduroPage } from "@/lib/watcher/extractors/blinduro";
import {
  parseVinohradskeSlapky,
  parseVinohradskeSlapkyPage,
} from "@/lib/watcher/extractors/vinohradskeslapky";
import { parseCyklomastale } from "@/lib/watcher/extractors/cyklomastale";
import { parseBikeCeladna } from "@/lib/watcher/extractors/bikeceladna";
import {
  parseBavsesportem,
  parseBavsesportemPage,
} from "@/lib/watcher/extractors/bavsesportem";
import * as httpMod from "@/lib/watcher/http";

afterEach(() => {
  vi.restoreAllMocks();
});

const BLINDURO_ZIMA_HTML = `<!doctype html><html lang="cs"><body>
<div class="news-item-detail">
  <article>
    <header><h1 itemprop="headline">Blinduro ZIMA</h1></header>
    <div class="text">
      <p><strong>27.02.2027</strong><br><span><strong>Slapy<br></strong></span><br>Jednodenní enduro závod v zimě pro fajnšmekry. Na oči.</p>
      <p>
        <a href="https://registrace.sportsoft.cz/webregistration.aspx?e=3704">Registrace</a>
        <a href="/user/documents/upload/Blinduro-27Z_Propozice_CZ_26-11-30.pdf">Propozice</a>
      </p>
    </div>
  </article>
</div>
</body></html>`;

const BLINDURO_PODZIM_HTML = `<!doctype html><html lang="cs"><body>
<div class="news-item-detail">
  <article>
    <header><h1 itemprop="headline">Blinduro PODZIM</h1></header>
    <div class="text">
      <p><strong><em><span>2. - 3.10.</span></em></strong><strong><em>2027<br></em></strong><strong><em>Karolinka<br></em></strong></p>
      <p><br>Rozlučka s enduro sezónou. Dva dny. Na oči</p>
      <p>
        <a href="https://bit.ly/blinduro-26P_signup">Registrace</a>
        <a href="/user/documents/upload/Blinduro-26P_Propozice_CZ_26-08-30.pdf">Propozice</a>
      </p>
    </div>
  </article>
</div>
</body></html>`;

const BLINDURO_GRAVEL_HTML = `<!doctype html><html lang="cs"><body>
<div class="news-item-detail">
  <article>
    <header><h1 itemprop="headline">Gravel Blinduro X</h1></header>
    <div class="text">
      <p><strong><em><span>4. - 5.9.2027</span><br>Česká Kanada</em></strong></p>
      <p>Lehkým terénem na kole s berany krásnou Českou Kanadou.</p>
      <p>
        <a href="https://registrace.sportsoft.cz/registration.aspx?e=3680">Registrace</a>
        <a href="/user/documents/upload/Blinduro-27G_Propozice_CZ_26-12-05.pdf">Propozice</a>
      </p>
    </div>
  </article>
</div>
</body></html>`;

const BLINDURO_2027_NEWS_HTML = `<!doctype html><html lang="cs"><body>
<div class="news-item-detail">
  <article>
    <header><h1 itemprop="headline">Termíny pro rok 2027</h1></header>
    <div class="text">
      <div><div>SAVE THE DATES FOR SEASON</div></div>
      <div>
        <div dir="auto">27.02. BLINDURO ZIMA; Slapy</div>
        <div dir="auto">10-11.04. BLINDURO POP-UP; TBA</div>
        <div dir="auto">08-09.05. BLINDURO 600; Lipno n. V.</div>
        <div dir="auto">12-13.06. BLINDURO FEST; Červená Voda</div>
        <div dir="auto">04-05.09. GRAVEL BLINDURO X; Albeř</div>
        <div dir="auto">02-03.10. BLINDURO PODZIM; Karolinka</div>
      </div>
    </div>
  </article>
</div>
</body></html>`;

const BLINDURO_HOME_HTML = `<!doctype html><html lang="cs"><body>
<nav>
  <a href="/zavody/blinduro-zima/">Blinduro ZIMA</a>
  <a href="/zavody/blinduro-podzim/">Blinduro PODZIM</a>
  <a href="/zavody/gravel-blinduro/">Gravel Blinduro X</a>
  <a href="/eshop/">Eshop</a>
</nav>
<div class="news-item">
  <a href="/novinky/terminy-pro-rok-2027/" title="Termíny pro rok 2027">
    <span class="title">Termíny pro rok 2027</span>
  </a>
</div>
</body></html>`;

const DOKSY_HOME_HTML = `<!DOCTYPE html><html lang="cs"><head><title>PRAHA - DOKSY :: Úvod</title></head>
<body>
  <section class="u-clearfix u-grey-5 u-section-1" id="sec-1320">
    <h3>Legendární Praha - Doksy</h3>
    <p>Vítejte na stránkách cyklistického závodu Praha - Doksy.<br>
    152 závoďáků na startu 44. ročníku legendárního jarního klání Praha-Doksy 2026.<br>
    Děkujeme všem za účast a těšíme se zase za rok, poslední květnový čtvrtek 27.05.2027!</p>
  </section>
</body></html>`;

const DOKSY_PROPOZICE_2026_HTML = `<!DOCTYPE html><html lang="cs"><body>
  <section class="u-section-1">
    <p>Závod se jede tradičně poslední čtvrtek v květnu, letos tedy 28.05.2026.
    <b>Start</b> ve Všetatech je plánován oddělený pro dva balíky a to <b>v 16:00 a 16:10</b>.
    Startovné je 530 Kč při registraci online do 26.05.2026.</p>
  </section>
</body></html>`;

const CYKLOMASTALE_HOME_HTML = `<!DOCTYPE html><html lang="cs"><body>
<header>
  <nav><ul><li><a href="/cs/gravel">Gravel</a></li><li><a href="/cs/propozice2026">Propozice</a></li></ul></nav>
  <h1 class="title">Sensor Cyklo Maštale</h1>
  <h3 class="motto">24. ročník závodu horských kol přírodní rezervací Maštale<br>Proseč 20. 6. 2026</h3>
</header>
<main id="main">
  <div class="main-article-wrapper">
    <div class="title"><h2><a href="/cs/25-rocnik-zavodu-se-bude-konat-19-cervna-2027">25. ročník závodu se bude konat 19. června 2027</a></h2></div>
  </div>
  <div class="main-article-wrapper">
    <div class="title"><h2><a href="/cs/50-kc-z-kazdeho-startovneho-jsme-venovali-nemocnemu-misovi">50 kč z každého startovného jsme věnovali nemocnému míšovi</a></h2></div>
  </div>
</main>
</body></html>`;

const CYKLOMASTALE_POST_HTML = `<!DOCTYPE html><html lang="cs"><body>
<header>
  <nav><ul><li><a href="/cs/gravel">Gravel</a></li></ul></nav>
  <h1 class="title">Sensor Cyklo Maštale</h1>
</header>
<main id="main">
  <h1>25. ročník závodu se bude konat 19. června 2027</h1>
  <p>25. ročník legendárního závodu Cyklo Maštale se uskuteční v sobotu 19. června 2027. Těšíme se na vás!</p>
</main>
</body></html>`;

const BIKECELADNA_HOME_HTML = `<!doctype html><html lang="cs"><body>
<h1 class="p1">HSF System Bike Čeladná</h1>
<article class="et_pb_post">
  <h2 class="entry-title"><a href="https://bikeceladna.cz/14-rocnik-zavodu-bude-21-8-2027/">14. ročník závodu bude 21.8.2027!</a></h2>
  <div class="post-content"><p>Zapište si do kalendáře - na startu dalšího ročníku se potkáme v sobotu 21.8.2027! Registrace budou spuštěny v průběhu února.</p></div>
</article>
<article class="et_pb_post">
  <h2 class="entry-title"><a href="https://bikeceladna.cz/dekujeme-ze-jste-tady-letos-byli-zase-s-nami/">Děkujeme, že jste tady letos byli zase s námí!</a></h2>
  <div class="post-content"><p>Srp 24, 2026 Letošní ročník HSF System Bike Čeladná je za námi.</p></div>
</article>
</body></html>`;

const BIKECELADNA_ZAVOD_2026_HTML = `<!doctype html><html lang="cs"><body>
<article><p><strong>Termín: </strong>22. 8. 2026</p><p>Bike Čeladná je závod v srdci Beskyd.</p></article>
</body></html>`;

const BAVSESPORTEM_RACE_HTML = `<!doctype html><html lang="cs"><head>
<link rel="canonical" href="https://bavsesportem.cz/cyklistickey-race/" />
</head><body>
<header><nav><a href="https://bavsesportem.cz/chocensky-pulmaraton/">Choceňský půlmaraton</a></nav></header>
<main>
  <h1 class="entry-title">Cyklistickey Race</h1>
  <div class="sak-race-hero">
    <div class="sak-race-hero__meta">
      <div class="sak-race-hero__meta-item">Termín: 1. 5. 2027</div>
      <div class="sak-race-hero__meta-item">Místo: Choceň - areál koupaliště</div>
    </div>
    <div class="sak-race-hero__buttons">
      <a class="sak-race-hero__button" href="#registrace">REGISTROVAT SE</a>
      <a class="sak-race-hero__button" href="https://bavsesportem.cz/prehled-prihlasenych/?race_id=14104">PŘEHLED PŘIHLÁŠENÝCH</a>
    </div>
  </div>
  <h2>Propozice</h2>
  <p>Hlavní závod je koncipován jako MTB 1/2 maraton (50 km). Termín pro rok 2027 je stanoven na 1. 5. 2027.</p>
</main>
</body></html>`;

const BAVSESPORTEM_ORLICE_HTML = `<!doctype html><html lang="cs"><head>
<link rel="canonical" href="https://bavsesportem.cz/orlice-cup/" />
</head><body>
<main>
  <h1 class="entry-title">Orlice Cup</h1>
  <div class="sak-race-hero">
    <div class="sak-race-hero__meta">
      <div class="sak-race-hero__meta-item">Termín: 3. 4. 2027</div>
      <div class="sak-race-hero__meta-item">Místo: Choceň, SaB stadion</div>
    </div>
  </div>
  <p>Hlavní závod je koncipován jako týmová štafeta ve složení běh, xc mtb a voda (na lodi). Orlice Man: Extrémní triatlon. Orlice IndiviDuo: individuální duatlon.</p>
</main>
</body></html>`;

const BAVSESPORTEM_PULMARATON_HTML = `<!doctype html><html lang="cs"><head>
<link rel="canonical" href="https://bavsesportem.cz/chocensky-pulmaraton/" />
</head><body>
<main>
  <h1 class="entry-title">Choceňský půlmaraton</h1>
  <div class="sak-race-hero">
    <div class="sak-race-hero__meta">
      <div class="sak-race-hero__meta-item">Termín: 2. 5. 2027</div>
      <div class="sak-race-hero__meta-item">Místo: Choceň - areál koupaliště</div>
    </div>
  </div>
  <p>Hlavní závod, Choceňský půlmaraton, je koncipován jako běžecký 1/2 maraton (21,1 km).</p>
</main>
</body></html>`;

const BAVSESPORTEM_HOME_HTML = `<!doctype html><html lang="cs"><body>
<div class="sak-races-grid">
  <a class="sak-race-card" href="https://bavsesportem.cz/orlice-cup/">
    <h3 class="sak-race-card__title">Orlice Cup 2027</h3>
    <div class="sak-race-card__date">3. 4. 2027</div>
    <div class="sak-race-card__location">Choceň, SaB stadion</div>
  </a>
  <a class="sak-race-card" href="https://bavsesportem.cz/cyklistickey-race/">
    <h3 class="sak-race-card__title">Cyklistickey Race</h3>
    <div class="sak-race-card__date">1. 5. 2027</div>
    <div class="sak-race-card__location">Choceň - areál koupaliště</div>
  </a>
  <a class="sak-race-card" href="https://bavsesportem.cz/chocensky-pulmaraton/">
    <h3 class="sak-race-card__title">Choceňský půlmaraton</h3>
    <div class="sak-race-card__date">2. 5. 2027</div>
    <div class="sak-race-card__location">Choceň - areál koupaliště</div>
  </a>
</div>
</body></html>`;

describe("Wave 2B repaired extractors", () => {
  describe("blinduro.ts", () => {
    it("extracts Blinduro ZIMA 2027 with registration & propozice PDF", () => {
      const events = parseBlinduroPage(
        "https://www.blinduro.com/zavody/blinduro-zima/",
        BLINDURO_ZIMA_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "blinduro-2027-02-27-blinduro zima",
        name: "Blinduro ZIMA",
        startDate: "2027-02-27",
        placeText: "Slapy",
        countryHint: "CZ",
        discipline: ["enduro"],
        seriesSlug: "blinduro",
        registrationUrl: "https://registrace.sportsoft.cz/webregistration.aspx?e=3704",
        regulationsUrl:
          "https://www.blinduro.com/user/documents/upload/Blinduro-27Z_Propozice_CZ_26-11-30.pdf",
      });
    });

    it("extracts Blinduro PODZIM 2027 range and ignores stale 2026 (26P) links", () => {
      const events = parseBlinduroPage(
        "https://www.blinduro.com/zavody/blinduro-podzim/",
        BLINDURO_PODZIM_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "blinduro-2027-10-02-blinduro podzim",
        name: "Blinduro PODZIM",
        startDate: "2027-10-02",
        endDate: "2027-10-03",
        placeText: "Karolinka",
        discipline: ["enduro"],
      });
      expect(events[0]!.registrationUrl).toBeUndefined();
      expect(events[0]!.regulationsUrl).toBeUndefined();
    });

    it("extracts all 6 2027 races from the season article and merges detail pages on homepage", async () => {
      vi.spyOn(httpMod, "fetchText").mockImplementation(async (url) => {
        if (url.includes("/novinky/terminy-pro-rok-2027/")) {
          return { ok: true, status: 200, text: BLINDURO_2027_NEWS_HTML };
        }
        if (url.includes("/zavody/blinduro-zima/")) {
          return { ok: true, status: 200, text: BLINDURO_ZIMA_HTML };
        }
        if (url.includes("/zavody/blinduro-podzim/")) {
          return { ok: true, status: 200, text: BLINDURO_PODZIM_HTML };
        }
        if (url.includes("/zavody/gravel-blinduro/")) {
          return { ok: true, status: 200, text: BLINDURO_GRAVEL_HTML };
        }
        return { ok: false, status: 404, text: "" };
      });

      const events = await parseBlinduro("https://www.blinduro.com/", BLINDURO_HOME_HTML);
      expect(events).toHaveLength(6);

      const popup = events.find((e) => e.name === "Blinduro POP-UP");
      expect(popup).toMatchObject({
        startDate: "2027-04-10",
        endDate: "2027-04-11",
        placeText: "Czech Republic",
      });

      const gravel = events.find((e) => e.name === "Gravel Blinduro X");
      expect(gravel).toMatchObject({
        startDate: "2027-09-04",
        endDate: "2027-09-05",
        placeText: "Albeř",
        discipline: ["gravel"],
        registrationUrl: "https://registrace.sportsoft.cz/registration.aspx?e=3680",
      });
    });
  });

  describe("vinohradskeslapky.ts", () => {
    it("extracts 2027 Praha - Doksy edition and confirms start venue Všetaty from propozice.php", async () => {
      vi.spyOn(httpMod, "fetchText").mockResolvedValue({
        ok: true,
        status: 200,
        text: DOKSY_PROPOZICE_2026_HTML,
      });

      const events = await parseVinohradskeSlapky(
        "https://doksy.vinohradskeslapky.com/",
        DOKSY_HOME_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "praha-doksy-2027-05-27",
        name: "Praha - Doksy",
        startDate: "2027-05-27",
        placeText: "Všetaty",
        countryHint: "CZ",
        discipline: ["road_race"],
        websiteUrl: "https://doksy.vinohradskeslapky.com/",
      });
    });

    it("ignores completed 2026 dates on propozice.php and skips vysledky.php", () => {
      expect(
        parseVinohradskeSlapkyPage(
          "https://doksy.vinohradskeslapky.com/propozice.php",
          DOKSY_PROPOZICE_2026_HTML,
        ),
      ).toEqual([]);
      expect(
        parseVinohradskeSlapkyPage(
          "https://doksy.vinohradskeslapky.com/vysledky.php",
          DOKSY_HOME_HTML,
        ),
      ).toEqual([]);
    });
  });

  describe("cyklomastale.ts", () => {
    it("extracts 2027 Cyklo Maštale from homepage news card while ignoring stale 2026 motto", () => {
      const events = parseCyklomastale(
        "https://www.cyklomastale.cz/cs",
        CYKLOMASTALE_HOME_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "cyklomastale-2027-06-19",
        name: "Sensor Cyklo Maštale",
        startDate: "2027-06-19",
        placeText: "Proseč",
        countryHint: "CZ",
        discipline: ["xcm", "gravel"],
        websiteUrl: "https://www.cyklomastale.cz/cs",
        sourceUrl:
          "https://www.cyklomastale.cz/cs/25-rocnik-zavodu-se-bude-konat-19-cervna-2027",
      });
    });

    it("extracts 2027 Cyklo Maštale from dedicated announcement post and skips old 2026 pages", () => {
      const events = parseCyklomastale(
        "https://www.cyklomastale.cz/cs/25-rocnik-zavodu-se-bude-konat-19-cervna-2027",
        CYKLOMASTALE_POST_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]!.startDate).toBe("2027-06-19");

      expect(
        parseCyklomastale(
          "https://www.cyklomastale.cz/cs/propozice2026",
          CYKLOMASTALE_POST_HTML,
        ),
      ).toEqual([]);
    });
  });

  describe("bikeceladna.ts", () => {
    it("extracts 2027 Bike Čeladná from homepage news card and ignores 2026 recaps / stale /zavod/", () => {
      const events = parseBikeCeladna("https://bikeceladna.cz/", BIKECELADNA_HOME_HTML);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "bikeceladna-2027-08-21",
        name: "HSF System Bike Čeladná",
        startDate: "2027-08-21",
        placeText: "Čeladná",
        countryHint: "CZ",
        discipline: ["xcm"],
        websiteUrl: "https://bikeceladna.cz/",
        sourceUrl: "https://bikeceladna.cz/14-rocnik-zavodu-bude-21-8-2027/",
      });

      expect(
        parseBikeCeladna("https://bikeceladna.cz/zavod/", BIKECELADNA_ZAVOD_2026_HTML),
      ).toEqual([]);
    });
  });

  describe("bavsesportem.ts", () => {
    it("extracts Cyklistickey Race 2027 with canonical URL, registration, and Propozice", () => {
      const events = parseBavsesportemPage(
        "https://bavsesportem.cz/cyklistickey-race-2027/",
        BAVSESPORTEM_RACE_HTML,
      );
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        externalId: "bavsesportem-2027-05-01-cyklistickey race",
        name: "Cyklistickey Race",
        startDate: "2027-05-01",
        placeText: "Choceň - areál koupaliště",
        countryHint: "CZ",
        discipline: ["xcm"],
        websiteUrl: "https://bavsesportem.cz/cyklistickey-race/",
        registrationUrl: "https://bavsesportem.cz/cyklistickey-race/#registrace",
        regulationsUrl: "https://bavsesportem.cz/cyklistickey-race/",
      });
    });

    it("excludes multisport Orlice Cup (triathlon/duathlon) and Choceňský půlmaraton (running)", async () => {
      expect(
        parseBavsesportemPage("https://bavsesportem.cz/orlice-cup/", BAVSESPORTEM_ORLICE_HTML),
      ).toEqual([]);
      expect(
        parseBavsesportemPage(
          "https://bavsesportem.cz/chocensky-pulmaraton/",
          BAVSESPORTEM_PULMARATON_HTML,
        ),
      ).toEqual([]);

      vi.spyOn(httpMod, "fetchText").mockImplementation(async (url) => {
        if (url.includes("/orlice-cup/")) {
          return { ok: true, status: 200, text: BAVSESPORTEM_ORLICE_HTML };
        }
        if (url.includes("/cyklistickey-race/")) {
          return { ok: true, status: 200, text: BAVSESPORTEM_RACE_HTML };
        }
        if (url.includes("/chocensky-pulmaraton/")) {
          return { ok: true, status: 200, text: BAVSESPORTEM_PULMARATON_HTML };
        }
        return { ok: false, status: 404, text: "" };
      });

      const homeEvents = await parseBavsesportem(
        "https://bavsesportem.cz/",
        BAVSESPORTEM_HOME_HTML,
      );
      expect(homeEvents).toHaveLength(1);
      expect(homeEvents[0]!.name).toBe("Cyklistickey Race");
    });
  });
});
