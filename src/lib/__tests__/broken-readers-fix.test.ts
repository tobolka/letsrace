import { describe, expect, it } from "vitest";
import { parseHynekMusil } from "@/lib/watcher/extractors/hynek";
import { isRoadCupUrl, parseRoadCup } from "@/lib/watcher/extractors/roadcup";

describe("Hynek Musil redesigned RAW JSON calendar", () => {
  it("parses 2027 cycling races from const RAW and skips running series", () => {
    const html = `<html><body><div id="upList"></div><script>
      const RAW=[["2027-3-20",1,"1. PPK*HK","Ejpovice","ČASOVKA NA GOLFU","M"],["2027-3-28",12,"","Kralovice","VELKÁ KRALOVICKÁ bežecké závody","M"],["2027-4-24",5,"1. ČP MTB","UCI C1","MĚSTO TOUŠKOV ",""],];
    </script></body></html>`;
    const events = parseHynekMusil("https://hynekmusil.cz/", html);
    expect(events).toHaveLength(2);
    expect(events[0]?.startDate).toBe("2027-03-20");
    expect(events[0]?.name).toBe("ČASOVKA NA GOLFU");
    expect(events[0]?.placeText).toBe("Ejpovice");
    expect(events[1]?.startDate).toBe("2027-04-24");
    expect(events[1]?.seriesSlug).toBe("cp-mtb");
  });

  it("skips Belgian cyclocross series outside public map coverage (X2O Trofee, Superprestige)", () => {
    const html = `<html><body><script>
      const RAW=[["2026-12-22",26,"X2O","Hofstade Plage","HOFSTADE","X"],["2026-12-23",25,"SP","Heusden-Zolder","ZOLDER","X"],["2027-3-20",1,"1. PPK*HK","Ejpovice","ČASOVKA NA GOLFU","M"],];
    </script></body></html>`;
    const events = parseHynekMusil("https://hynekmusil.cz/", html);
    expect(events).toHaveLength(1);
    expect(events[0]?.name).toBe("ČASOVKA NA GOLFU");
    expect(parseHynekMusil("https://hynekmusil.cz/?serialosss=x2o", html)).toEqual([]);
    expect(parseHynekMusil("https://hynekmusil.cz/?serialosss=sp", html)).toEqual([]);
  });
});

describe("RoadCup adapter", () => {
  it("extracts dated race cards and links from roadcycling.cz/roadcup/rocnik-2027", () => {
    expect(isRoadCupUrl("https://www.roadcycling.cz/roadcup/rocnik-2027")).toBe(true);
    const html = `
      <div class="panel panel-default panel-roadcup">
        <!-- ff|article|42708 -->
        <h2>Peklo Severu Road <br>RR 60,6 km <br><small>24.04.2027</small></h2>
        <div class="buttons">
          <a class="btn btn-light" href="https://www.pekloseveruroad.cz/cz/rocnik-2027/1-zavod/">Rozpis</a>
          <a class="btn btn-light" href="https://nasecasomira.cz/events/ps_2027/">Přihlášky</a>
        </div>
      </div>`;
    const events = parseRoadCup("https://www.roadcycling.cz/roadcup/rocnik-2027", html);
    expect(events).toHaveLength(1);
    expect(events[0]?.startDate).toBe("2027-04-24");
    expect(events[0]?.name).toBe("Peklo Severu Road RR 60,6 km");
    expect(events[0]?.regulationsUrl).toBe("https://www.pekloseveruroad.cz/cz/rocnik-2027/1-zavod/");
    expect(events[0]?.registrationUrl).toBe("https://nasecasomira.cz/events/ps_2027/");
    expect(events[0]?.seriesSlug).toBe("roadcup");
  });
});
