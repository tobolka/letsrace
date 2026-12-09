import { describe, expect, it, vi } from "vitest";
import { extractWithAdapter } from "@/lib/watcher/extractors/adapters";
import { parseZavodniCasomira } from "@/lib/watcher/extractors/zavodnicasomira";
import { parseVychodRoadLiga } from "@/lib/watcher/extractors/vychodroadliga";
import { parseRoadStage } from "@/lib/watcher/extractors/roadstage";
import { parseSpmtb, parseSpmtbHtml } from "@/lib/watcher/extractors/spmtb";
import { parseZlmtb, parseZlmtbHarmonogram } from "@/lib/watcher/extractors/zlmtb";
import * as httpMod from "@/lib/watcher/http";

const ZAVODNICASOMIRA_RSC_HTML = (() => {
  const payload = {
    initialRaces: [
      {
        id: "pitbike-moravia-2027-1",
        name: "Pitbike Moravia",
        discipline: "Pitbike / motokros",
        place: "Místo bude upřesněno",
        year: 2027,
        date: "2027-04-17",
        links: { website: "https://www.pitbikemoravia.cz/" },
        pages: { info: { mode: "external", url: "https://www.pitbikemoravia.cz/" }, registration: { mode: "none" }, results: { mode: "none" } },
      },
      {
        id: "okolo-stejskala-2027",
        name: "Okolo Stejskala",
        discipline: "MTB cyklistika",
        place: "Rouchovany · koupaliště Stejskal",
        region: "Kraj Vysočina",
        year: 2027,
        date: "2027-05-22",
        links: {
          website: "https://okolo-stejskala.webnode.cz/",
          registration: "/zavody/okolo-stejskala/2027/registrace",
          results: "/zavody/okolo-stejskala/2027/vysledky",
        },
        pages: {
          info: { mode: "external", url: "https://okolo-stejskala.webnode.cz/" },
          registration: { mode: "internal" },
          results: { mode: "internal" },
        },
        details: {
          registrationOpensAt: "2026-12-01T10:00:00+01:00",
          registrationClosesAt: "2027-05-20T20:00:00+02:00",
          status: "scheduled",
          distances: [
            { label: "Trasa A", km: 40 },
            { label: "Trasa B", km: 20 },
          ],
        },
      },
      {
        id: "tour-de-kosova-2027",
        name: "Tour de Kosová 2027",
        discipline: "MTB cyklistika",
        place: "Moravské Budějovice",
        region: "Kraj Vysočina",
        year: 2027,
        date: "2027-08-21",
        links: { website: "/zavody/tour-de-kosova/2027" },
        pages: { info: { mode: "internal" }, registration: { mode: "none" }, results: { mode: "none" } },
        details: {
          status: "scheduled",
          officialWebsite: "https://tourdekosova.cz/",
          distances: [{ label: "Trasa A", km: 48.8 }],
        },
      },
      {
        id: "okolo-stejskala-2026",
        name: "Okolo Stejskala",
        discipline: "MTB cyklistika",
        place: "Rouchovany · koupaliště Stejskal",
        year: 2026,
        date: "2026-05-23",
        links: {
          website: "https://okolo-stejskala.webnode.cz/",
          results: "https://okolo-stejskala.webnode.cz/vysledky/",
        },
        pages: { info: { mode: "external" }, registration: { mode: "none" }, results: { mode: "external" } },
      },
      {
        id: "tour-de-kosova-2026",
        name: "Tour de Kosová",
        discipline: "MTB cyklistika",
        place: "Areál letního koupaliště, Moravské Budějovice",
        year: 2026,
        date: "2026-08-22",
        links: { website: "https://tourdekosova.cz/" },
        pages: { info: { mode: "external" }, registration: { mode: "none" }, results: { mode: "none" } },
      },
      {
        id: "tour-de-kosova",
        name: "Tour de Kosová",
        discipline: "MTB cyklistika",
        place: "Moravské Budějovice",
        year: 2026,
        date: "2026-08-22",
        links: { website: "/zavody/tour-de-kosova/2026" },
        pages: { info: { mode: "internal" }, registration: { mode: "internal" }, results: { mode: "internal" } },
      },
      {
        id: "okolo-stejskala-2025-1",
        name: "Okolo Stejskala",
        discipline: "MTB cyklistika",
        place: "Rouchovany",
        year: 2025,
        date: "$undefined",
        links: { website: "/zavody/okolo-stejskala-1/2025" },
      },
      {
        id: "beh-mezi-mosty-2027",
        name: "Běh mezi mosty",
        discipline: "Silniční a terénní běh",
        place: "Písek",
        year: 2027,
        date: "2027-09-05",
      },
    ],
  };
  const chunk = `1:["$","$L9",null,${JSON.stringify(payload)}]`;
  return `<!DOCTYPE html><html lang="cs"><body><script>self.__VINEXT_RSC_CHUNKS__=self.__VINEXT_RSC_CHUNKS__||[];self.__VINEXT_RSC_CHUNKS__.push(${JSON.stringify(chunk)})</script></body></html>`;
})();

const VYCHODROADLIGA_HTML = `<!DOCTYPE html><html lang="sk"><head><base href="https://www.vychodroadliga.sk/"></head><body>
<div class="mod_eventlist mod_eventlist_v2">
  <div class="autogrid_wrapper block event layout_list upcoming cal_4">
    <div class="autogrid one_sixth block date"> 07 Feb </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/detska-liga-a-babica-2-kolo-uzovske-peklany" itemprop="url" title="Detská liga A. Babiča - 2. kolo Uzovské Pekľany (Nedeľa, 2027-02-07)">Detská liga A. Babiča - 2. kolo Uzovské Pekľany</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Uzovské Pekľany</div>
  </div>
  <div class="autogrid_wrapper block event layout_list upcoming cal_3">
    <div class="autogrid one_sixth block date"> 03 Apr </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/cyklisticke-sustredenie-vrl-tribunj-chorvatsko-2027" itemprop="url" title="Cyklistické sústredenie VRL - Tribunj, Chorvátsko (3.–10.4.2027) (Sobota, 2027-04-03)">Cyklistické sústredenie VRL - Tribunj, Chorvátsko (3.–10.4.2027)</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Tribunj, Chorvátsko</div>
  </div>
  <div class="autogrid_wrapper block event layout_list upcoming cal_1">
    <div class="autogrid one_sixth block date"> 25 Apr </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/vrl-2027-1-kolo-o-pohar-primatora-mesta-sabinov" itemprop="url" title="VRL 2027 - 1. kolo - O pohár primátora mesta Sabinov p. j. + SP Masters (Nedeľa, 2027-04-25)">VRL 2027 - 1. kolo - O pohár primátora mesta Sabinov p. j. + SP Masters</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Sabinov - Buče</div>
  </div>
  <div class="autogrid_wrapper block event layout_list upcoming cal_1">
    <div class="autogrid one_sixth block date"> 26 Jún </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/vrl-2027-spissky-hrhov-uloza" itemprop="url" title="VRL 2027 - 6. Kolo Spišský Hrhov – Uloža č. v. + vrchárska súťaž (Sobota, 2027-06-26)">VRL 2027 - 6. Kolo Spišský Hrhov – Uloža č. v. + vrchárska súťaž</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Spišský Hrhov – Uloža</div>
  </div>
  <div class="autogrid_wrapper block event layout_list upcoming cal_1">
    <div class="autogrid one_sixth block date"> 03 Júl </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/vrl-2025-10-kolo-sarisske-bohdanovce-casovka-a-preteky-s-hromadnym-startom-plus-mrc" itemprop="url" title="VRL 2027 - 7 a 8. kolo VL Šarišské Bohdanovce časovka a preteky s hromadným štartom + SP Masters (Sobota, 2027-07-03)">VRL 2027 - 7 a 8. kolo VL Šarišské Bohdanovce časovka a preteky s hromadným štartom + SP Masters</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Šarišské Bohdanovce</div>
  </div>
</div>
<div class="mod_eventlist mod_eventlist_v2">
  <div class="autogrid_wrapper block event layout_list upcoming cal_1">
    <div class="autogrid one_sixth block date"> 25 Apr </div>
    <div class="autogrid two_sixth block title">
      <a href="/preteky-detail/vrl-2027-1-kolo-o-pohar-primatora-mesta-sabinov" itemprop="url" title="VRL 2027 - 1. kolo - O pohár primátora mesta Sabinov p. j. + SP Masters (Nedeľa, 2027-04-25)">VRL 2027 - 1. kolo - O pohár primátora mesta Sabinov p. j. + SP Masters</a>
    </div>
    <div class="autogrid three_sixth block location"><i class="fa fa-location-arrow"></i> Sabinov - Buče</div>
  </div>
</div></body></html>`;

const ROADSTAGE_HOME_HTML = `<!DOCTYPE html><html lang="cs"><body>
<div class="hp-race-copy">
  <time>5. 6. 2027</time>
  <h3>Orlické hory</h3>
  <p>Horská vlajková loď RoadStage. Komáří vrch a Šerlich.</p>
  <nav class="hp-race-actions"><a href="/orlicke-hory">Detail závodu <span>→</span></a><a href="/registrace">Registrace <span>↗</span></a></nav>
</div>
<div class="hp-race-copy">
  <time>11. 9. 2027</time>
  <h3>Hradec Králové</h3>
  <p>Chrám rychlosti mezi Hradcem Králové a Chocní.</p>
  <nav class="hp-race-actions"><a href="/hradec-kralove">Detail závodu <span>→</span></a><a href="/registrace">Registrace <span>↗</span></a></nav>
</div>
<div class="hp-race-copy">
  <time>12. 9. 2027</time>
  <h3>Grande Finale</h3>
  <p>Městský závod s tradicí od roku 1964.</p>
  <div class="hp-race-sale"><span>VCHK Hobby · Hradecká pětka</span></div>
  <nav class="hp-race-actions"><a href="/grande-finale">Detail závodu <span>→</span></a><a href="/registrace">Registrace <span>↗</span></a></nav>
</div>
</body></html>`;

const ROADSTAGE_DETAIL_HTML = `<!DOCTYPE html><html lang="cs"><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"SportsEvent","@id":"https://www.roadstage.cz/orlicke-hory#event-2027","name":"Road Stage Orlické hory 2027","url":"https://www.roadstage.cz/orlicke-hory","description":"Horská vlajková loď RoadStage.","startDate":"2027-06-05T11:10:00+02:00","location":{"@type":"Place","name":"Deštné v Orlických horách","address":{"@type":"PostalAddress","addressLocality":"Deštné v Orlických horách","addressCountry":"CZ"}},"offers":[{"@type":"Offer","name":"StageRALLY","url":"https://registrace.sportsoft.cz/registration.aspx?e=3630"}]}</script>
</head><body><h1>Road Stage Orlické hory 2027</h1></body></html>`;

const SPMTB_TRIBE_HTML = `<!doctype html><html lang="cs"><body>
<div class="tribe-events-calendar-list__event">
  <h4 class="tribe-events-calendar-list__event-title">
    <a href="https://www.spmtb.cz/kalendar-akce/casovka-na-senovou/" class="tribe-events-calendar-list__event-title-link">Časovka na Senovou</a>
  </h4>
  <time class="tribe-events-calendar-list__event-datetime" datetime="2026-07-05">5 července / 08:00 - 17:00</time>
  <address class="tribe-events-calendar-list__event-venue">
    <span class="tribe-events-calendar-list__event-venue-title">Hrabenov</span>
  </address>
</div>
<div class="tribe-events-calendar-list__event">
  <h4 class="tribe-events-calendar-list__event-title">
    <a href="https://www.spmtb.cz/kalendar-akce/mohelnicky-1-2-maraton/" class="tribe-events-calendar-list__event-title-link">Mohelnický 1/2 maraton</a>
  </h4>
  <time class="tribe-events-calendar-list__event-datetime" datetime="2026-09-06">6 září / 08:00 - 17:00</time>
  <address class="tribe-events-calendar-list__event-venue">
    <span class="tribe-events-calendar-list__event-venue-title">Mohelnice</span>
  </address>
</div>
<div class="tribe-events-calendar-list__event">
  <h4 class="tribe-events-calendar-list__event-title">
    <a href="https://www.spmtb.cz/kalendar-akce/zaverecne-vyhlaseni/" class="tribe-events-calendar-list__event-title-link">Závěrečné vyhlášení</a>
  </h4>
  <time class="tribe-events-calendar-list__event-datetime" datetime="2026-10-28">28 října / 08:00 - 17:00</time>
  <address class="tribe-events-calendar-list__event-venue">
    <span class="tribe-events-calendar-list__event-venue-title">AutoCamp Krásné</span>
  </address>
</div>
</body></html>`;

const SPMTB_HOME_HTML = `<!doctype html><html lang="cs"><body>
<ul class="wp-block-latest-posts__list has-dates wp-block-latest-posts">
  <li>
    <a class="wp-block-latest-posts__post-title" href="https://www.spmtb.cz/zaverecne-vyhlaseni-sezony-2026/">Závěrečné vyhlášení sezóny 2026</a>
    <time datetime="2026-10-14T09:28:01+02:00">14/10/2026</time>
  </li>
  <li>
    <a class="wp-block-latest-posts__post-title" href="https://www.spmtb.cz/mohelnicky-1-2-maraton-2026/">Mohelnický 1/2 maraton 2026</a>
    <time datetime="2026-08-25T09:38:55+02:00">25/08/2026</time>
    <div class="wp-block-latest-posts__post-excerpt">Propozice k poslednímu závodu sezóny , který se pojede 6.9.2026 najdete zde</div>
  </li>
  <li>
    <a class="wp-block-latest-posts__post-title" href="https://www.spmtb.cz/xc-hyncice-2026/">XC Hynčice 2026</a>
    <time datetime="2026-08-08T16:05:37+02:00">08/08/2026</time>
    <div class="wp-block-latest-posts__post-excerpt">Propozice k závodu v Hynčicích, který proběhne 22.8.2026 najdete tady odkaz na přihlašování: https://forms.gle/pijqNkoTrNFVVFCg9</div>
  </li>
</ul></body></html>`;

const ZLMTB_HARMONOGRAM_HTML = `<!DOCTYPE html><html lang="pl"><body>
<nav><a href="/regulamin-pzu-zachodnia-liga-mtb-2026">Regulamin</a></nav>
<table class="views-table cols-0"><caption>rok: 2026</caption><tbody>
  <tr>
    <td class="harmonogram-termin"><span property="dc:date" content="2026-10-04T00:00:00+02:00" class="date-display-single">4.10.2026</span></td>
    <td class="harmonogram-miejscowosc">Bogdaniec</td>
    <td class="harmonogram-opis"><p>Finał PZU ZACHODNIA LIGA MTB.</p><a href="/harmonogram/pzu-zachodnia-liga-mtb-bogdaniec-final-04102026">zobacz szczegóły</a></td>
  </tr>
  <tr>
    <td class="harmonogram-termin"><span property="dc:date" content="2026-05-03T00:00:00+02:00" class="date-display-single">3.05.2026</span></td>
    <td class="harmonogram-miejscowosc">Gorzów Wlkp.</td>
    <td class="harmonogram-opis"><p>Jest maj, musi być XC.</p><a href="/harmonogram/pzu-zachodnia-liga-mtb-gorzow-wlkp-xc-03052026">zobacz szczegóły</a></td>
  </tr>
</tbody></table>
<table class="views-table cols-0"><caption>rok: 2025</caption><tbody>
  <tr>
    <td class="harmonogram-termin"><span property="dc:date" content="2025-09-14T00:00:00+02:00" class="date-display-single">14.09.2025</span></td>
    <td class="harmonogram-miejscowosc">Bogdaniec</td>
    <td class="harmonogram-opis"><p>WIELKI FINAŁ w Bogdańcu 14.09.2025.</p><a href="/harmonogram/zachodnia-liga-mtb-bogdaniec-14092025">zobacz szczegóły</a></td>
  </tr>
</tbody></table>
</body></html>`;

describe("Phase 2 Workstream 3: repaired multi-race readers", () => {
  it("zavodnicasomira.cz extracts 2026 & 2027 cycling races and excludes motorsports/running/undated", async () => {
    const events = parseZavodniCasomira("https://zavodnicasomira.cz/zavody", ZAVODNICASOMIRA_RSC_HTML);
    expect(events).toHaveLength(4);

    const stejskal2027 = events.find((e) => e.startDate === "2027-05-22")!;
    const stejskal2026 = events.find((e) => e.startDate === "2026-05-23")!;
    expect(stejskal2027.externalId).not.toBe(stejskal2026.externalId);
    expect(stejskal2027).toMatchObject({
      externalId: "zavodnicasomira-2027-05-22-okolo stejskala",
      name: "Okolo Stejskala",
      placeText: "Rouchovany · koupaliště Stejskal",
      countryHint: "CZ",
      discipline: ["mtb"],
      websiteUrl: "https://okolo-stejskala.webnode.cz/",
      registrationUrl: "https://zavodnicasomira.cz/zavody/okolo-stejskala/2027/registrace",
      resultsUrl: "https://zavodnicasomira.cz/zavody/okolo-stejskala/2027/vysledky",
      registrationOpensAt: "2026-12-01",
      registrationClosesAt: "2027-05-20",
    });
    expect(stejskal2027.categories).toEqual([
      { name: "Trasa A", distanceKm: 40 },
      { name: "Trasa B", distanceKm: 20 },
    ]);

    const kosova2027 = events.find((e) => e.startDate === "2027-08-21")!;
    expect(kosova2027.websiteUrl).toBe("https://tourdekosova.cz/");
    expect(kosova2027.sourceUrl).toBe("https://zavodnicasomira.cz/zavody/tour-de-kosova/2027");

    // Adapter routing & detail-page skipping
    const adapted = await extractWithAdapter("zavodnicasomira.cz", "https://zavodnicasomira.cz/zavody", ZAVODNICASOMIRA_RSC_HTML);
    expect(adapted?.strategy).toBe("adapter:zavodnicasomira");
    expect(adapted?.events).toHaveLength(4);
    expect(await extractWithAdapter("zavodnicasomira.cz", "https://zavodnicasomira.cz/zavody/tour-de-kosova/2027", "<html></html>")).toEqual({
      events: [],
      strategy: "adapter:zavodnicasomira-skip",
    });
  });

  it("vychodroadliga.sk parses VRL road and Detská liga kids MTB races while skipping training camps", async () => {
    const events = parseVychodRoadLiga("https://www.vychodroadliga.sk/preteky", VYCHODROADLIGA_HTML);
    expect(events).toHaveLength(4);
    expect(events.some((e) => /s[úu]stredenie/i.test(e.name))).toBe(false);

    const kids = events.find((e) => e.startDate === "2027-02-07")!;
    expect(kids).toMatchObject({
      externalId: "vrl-2027-02-07-detska liga a babica 2 kolo uzovske peklany",
      placeText: "Uzovské Pekľany",
      countryHint: "SK",
      discipline: ["mtb"],
      audience: "kids",
      seriesSlug: "detska-liga-adriana-babica",
      sourceUrl: "https://www.vychodroadliga.sk/preteky-detail/detska-liga-a-babica-2-kolo-uzovske-peklany",
    });

    const sabinov = events.find((e) => e.startDate === "2027-04-25")!;
    expect(sabinov).toMatchObject({
      discipline: ["road_race"],
      seriesSlug: "vychod-road-liga",
      placeText: "Sabinov - Buče",
    });

    const hillClimb = events.find((e) => e.startDate === "2027-06-26")!;
    expect(hillClimb.discipline).toEqual(["hill_climb"]);

    const combined = events.find((e) => e.startDate === "2027-07-03")!;
    expect(combined.discipline).toEqual(["road_race", "tt"]);

    const adapted = await extractWithAdapter("vychodroadliga.sk", "https://www.vychodroadliga.sk/preteky", VYCHODROADLIGA_HTML);
    expect(adapted?.strategy).toBe("adapter:vrl");
    expect(adapted?.events).toHaveLength(4);
  });

  it("roadstage.cz parses homepage cards and subpage SportsEvent JSON-LD with identical externalIds", async () => {
    const homeEvents = parseRoadStage("https://www.roadstage.cz/", ROADSTAGE_HOME_HTML);
    expect(homeEvents).toHaveLength(3);

    const detailEvents = parseRoadStage("https://www.roadstage.cz/orlicke-hory", ROADSTAGE_DETAIL_HTML);
    expect(detailEvents).toHaveLength(1);
    expect(detailEvents[0]).toMatchObject({
      externalId: homeEvents[0]!.externalId,
      startDate: "2027-06-05",
      placeText: "Deštné v Orlických horách",
      registrationUrl: "https://registrace.sportsoft.cz/registration.aspx?e=3630",
      seriesSlug: "road-stage",
      discipline: ["road_race"],
    });

    const grandeFinale = homeEvents.find((e) => e.startDate === "2027-09-12")!;
    expect(grandeFinale.placeText).toBe("Hradec Králové");
    expect(grandeFinale.discipline).toEqual(["criterium", "road_race"]);

    expect(await extractWithAdapter("roadstage.cz", "https://www.roadstage.cz/stage-academy/mallorca", ROADSTAGE_HOME_HTML)).toEqual({
      events: [],
      strategy: "adapter:roadstage-skip",
    });
  });

  it("spmtb.cz parses Tribe calendar races and homepage news excerpts while skipping award nights", async () => {
    const tribeEvents = parseSpmtbHtml("https://www.spmtb.cz/kalendar-zavodu/seznam/?eventDisplay=past", SPMTB_TRIBE_HTML);
    expect(tribeEvents).toHaveLength(2);
    expect(tribeEvents[0]).toMatchObject({
      externalId: "spmtb-2026-07-05-casovka na senovou",
      startDate: "2026-07-05",
      placeText: "Hrabenov",
      discipline: ["mtb", "tt"],
      seriesSlug: "sumpersky-pohar-mtb",
    });
    expect(tribeEvents[1]).toMatchObject({
      externalId: "spmtb-2026-09-06-mohelnicky 1 2 maraton",
      discipline: ["xcm"],
      placeText: "Mohelnice",
    });

    const homeEvents = parseSpmtbHtml("https://www.spmtb.cz/", SPMTB_HOME_HTML);
    expect(homeEvents).toHaveLength(2);
    expect(homeEvents[0]).toMatchObject({
      externalId: "spmtb-2026-09-06-mohelnicky 1 2 maraton",
      startDate: "2026-09-06",
      placeText: "Mohelnice",
    });
    expect(homeEvents[1]).toMatchObject({
      externalId: "spmtb-2026-08-22-xc hyncice",
      startDate: "2026-08-22",
      registrationUrl: "https://forms.gle/pijqNkoTrNFVVFCg9",
    });

    const spy = vi.spyOn(httpMod, "fetchText").mockImplementation(async (targetUrl: string) => {
      if (targetUrl.includes("eventDisplay=past")) return { ok: true, status: 200, text: SPMTB_TRIBE_HTML };
      return { ok: true, status: 200, text: "<html><body>0 akce found.</body></html>" };
    });
    try {
      const merged = await parseSpmtb("https://www.spmtb.cz/", SPMTB_HOME_HTML);
      expect(merged.map((e) => e.startDate)).toEqual(["2026-07-05", "2026-09-06", "2026-08-22"]);
    } finally {
      spy.mockRestore();
    }
  });

  it("zlmtb.com parses active harmonogram tables and skips historical seasons before 2026", async () => {
    const events = parseZlmtbHarmonogram("https://zlmtb.com/harmonogram", ZLMTB_HARMONOGRAM_HTML);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      externalId: "zlmtb-2026-10-04-bogdaniec",
      startDate: "2026-10-04",
      placeText: "Bogdaniec",
      countryHint: "PL",
      discipline: ["xcm"],
      seriesSlug: "zachodnia-liga-mtb",
      regulationsUrl: "https://zlmtb.com/regulamin-pzu-zachodnia-liga-mtb-2026",
    });
    expect(events[1]).toMatchObject({
      externalId: "zlmtb-2026-05-03-gorzow wlkp",
      discipline: ["xco"],
    });

    const spy = vi.spyOn(httpMod, "fetchText").mockResolvedValue({
      ok: true,
      status: 200,
      text: ZLMTB_HARMONOGRAM_HTML,
    });
    try {
      const adapted = await extractWithAdapter("zlmtb.com", "https://zlmtb.com/", "<html><body></body></html>");
      expect(adapted?.strategy).toBe("adapter:zlmtb");
      expect(adapted?.events).toHaveLength(2);
    } finally {
      spy.mockRestore();
    }

    expect(await extractWithAdapter("zlmtb.com", "https://zlmtb.com/aktualnosci/test", "<html></html>")).toEqual({
      events: [],
      strategy: "adapter:zlmtb-skip",
    });
  });

  it("ensures every extracted externalId includes the year or full startDate", () => {
    const all = [
      ...parseZavodniCasomira("https://zavodnicasomira.cz/zavody", ZAVODNICASOMIRA_RSC_HTML),
      ...parseVychodRoadLiga("https://www.vychodroadliga.sk/preteky", VYCHODROADLIGA_HTML),
      ...parseRoadStage("https://www.roadstage.cz/", ROADSTAGE_HOME_HTML),
      ...parseSpmtbHtml("https://www.spmtb.cz/kalendar-zavodu/seznam/?eventDisplay=past", SPMTB_TRIBE_HTML),
      ...parseZlmtbHarmonogram("https://zlmtb.com/harmonogram", ZLMTB_HARMONOGRAM_HTML),
    ];
    expect(all.length).toBeGreaterThan(10);
    for (const ev of all) {
      const year = ev.startDate.slice(0, 4);
      expect(ev.externalId.includes(ev.startDate) || ev.externalId.includes(year)).toBe(true);
    }
  });
});
