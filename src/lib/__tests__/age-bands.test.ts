import { describe, expect, it } from "vitest";
import { ageCategoriesFromList } from "@/lib/age-bands";

it("reads Wood Bikerally's birth-year upper and lower directions", () => {
  expect(ageCategoriesFromList([{ name: "Střelci ročník 2012 – a výš" }], { refYear: 2026 })).toEqual(["u7", "u9", "u11", "u13", "u15", "kids", "youth"]);
  expect(ageCategoriesFromList([{ name: "Legendy ročník 1981 a níže" }], { refYear: 2026 })).toEqual(["masters"]);
});

const names = (list: string[]) => ageCategoriesFromList(list.map((name) => ({ name })));

describe("ageCategoriesFromList", () => {
  it("reads Sumator classes by their stated ages", () => {
    expect(
      ageCategoriesFromList([
        { name: "KI - kadeti, 15 - 16 let (2010 - 2011)", ageMin: 15, ageMax: 16 },
        { name: "A - muži, 19 - 29 let (1997 - 2007)", ageMin: 19, ageMax: 29 },
        { name: "E - muži, 60 a více let ( 1966 a starší)", ageMin: 60 },
        { name: "SI - starší žáci, 0 - 14 let (2012 a mladší )", ageMin: 0, ageMax: 14 },
      ]),
    ).toEqual(["u7", "u9", "u11", "u13", "u15", "u17", "kids", "youth", "amateur", "masters"]);
  });

  it("reads the Czech federation's class names", () => {
    expect(
      names([
        "Elite", "Junior", "Juniorky", "Kadeti", "Kadetky", "Masters", "U23",
        "Žáci - mladší", "Žáci - starší", "Žákyně - starší", "Ženy", "Žákyně - mladší",
      ]),
    ).toEqual(["u13", "u15", "u17", "youth", "junior", "u23", "elite", "masters"]);
  });

  it("reads kids' classes and bare BMX ages", () => {
    expect(names(["Odrážedla", "Předžáci"])).toEqual(["u7", "u9", "u11", "kids"]);
    expect(names(["Boys 9-10", "Girls 7 a mladší"])).toEqual(["u9", "u11", "kids"]);
    expect(names(["U11", "U 15"])).toEqual(["u11", "u15", "kids", "youth"]);
  });

  it("adds nothing for a list that says nothing about age", () => {
    expect(names(["26 km", "13 km", "Jesenický šnek trasa 3 km"])).toEqual([]);
  });

  it("reads the forms' abbreviations and ignores what is not a class", () => {
    expect(names(["Ml. žáci", "st. žákyně"])).toEqual(["u13", "u15", "youth"]);
    expect(names(["pro ostatní kategorie", "- nejmladší", "Kategorie od 6ti let"])).toEqual([]);
  });

  it("reads birth years as ages in the race's season", () => {
    expect(
      ageCategoriesFromList(
        [{ name: "Kadeti 2011–2012" }, { name: "Žáci starší 2013 a mladší" }, { name: "Muži E 1966 a starší" }],
        { refYear: 2026 },
      ),
    ).toEqual(["u7", "u9", "u11", "u13", "u15", "u17", "kids", "youth", "masters"]);
  });

  it("reads ages written out in the name", () => {
    expect(names(["muži 15-35 let", "muži 36 let -60 let", "Mini 4-5 let"])).toEqual(["u7", "u17", "kids", "youth", "junior", "amateur", "masters"]);
  });
});

describe("other federations' class names", () => {
  it("reads tight birth-year ranges and every admitted child band", () => {
    expect(ageCategoriesFromList([{ name: "Mini Kids Jahrgang 2016-2019" }, { name: "Kids Jahrgang 2011-2015" }], { refYear: 2026 }))
      .toEqual(["u9", "u11", "u13", "u15", "u17", "kids", "youth"]);
  });
  it("does not turn an adult birth-year ceiling into one exact age", () => {
    expect(ageCategoriesFromList([{ name: "Damen bis 2010" }], { refYear: 2026 })).toEqual(expect.arrayContaining(["u17", "youth", "junior", "amateur"]));
    // The admitted 18-year-olds also need to match the junior age filter.
    expect(ageCategoriesFromList([{ name: "Erwachsene ab 1987" }], { refYear: 2026 })).toEqual(["junior", "amateur"]);
  });
  it("places Italian, Dutch, Polish and French youth classes", async () => {
    const { ageCategoriesFromList } = await import("@/lib/age-bands");
    const one = (n: string) => ageCategoriesFromList([{ name: n }], { refYear: 2026 }).filter((a) => a !== "kids" && a !== "youth");
    expect(one("Esordienti")).toEqual(["u13", "u15"]);
    expect(one("Allievi")).toEqual(["u17"]);
    expect(one("Nieuwelingen")).toEqual(["u17"]);
    expect(one("Młodzik")).toEqual(["u15"]);
    expect(one("Juniores")).toEqual(["junior"]);
    expect(one("Hobby Frauen")).toEqual(["amateur"]);
    expect(one("Elite e Under 23")).toEqual(["u23"]);
  });
});

it("keeps every admitted child band for an open upper age limit", () => {
  expect(names(["kluci do 8 let"])).toEqual(["u7", "u9", "kids"]);
  expect(ageCategoriesFromList([{name:"2018 a mladší"}],{refYear:2026})).toEqual(["u7","u9","kids"]);
  expect(names(["Laufradrennen"])).toEqual(["kids"]);
});

describe("class names read from regulations", () => {
  const one = (name: string) => ageCategoriesFromList([{ name }], { refYear: 2027 });
  it("reads an age after an adult class as masters, not the open race", () => {
    expect(one("muži 40")).toEqual(["masters"]);
    expect(one("Muži 50")).toEqual(["masters"]);
    expect(one("ženy 40")).toEqual(["masters"]);
    expect(one("K50, M50")).toEqual(["masters"]);
    expect(one("ženy")).toEqual(["elite"]);
  });
  it("reads bare masters age bands", () => {
    expect(one("40-44")).toEqual(["masters"]);
    expect(one("75-79")).toEqual(["masters"]);
  });
  it("reads Slovak pupils", () => {
    expect(one("Mladší žiaci")).toEqual(["u13", "youth"]);
    expect(one("Starší žiaci")).toEqual(["u15", "youth"]);
    expect(one("Žiačky")).toEqual(["u13", "u15", "youth"]);
  });
  it("reads Polish federation classes", () => {
    expect(one("Żakini")).toEqual(["u13", "youth"]);
    expect(one("Młodziczka")).toEqual(["u15", "youth"]);
    expect(one("Orlik")).toEqual(["u23"]);
    expect(one("Orliczka")).toEqual(["u23"]);
    expect(one("Amator M/K")).toEqual(["amateur"]);
  });
  it("reads abbreviations and Italian classes", () => {
    expect(one("Jun.")).toEqual(["junior"]);
    expect(one("JUN M/F")).toEqual(["junior"]);
    expect(one("ESO M/F")).toEqual(["u13", "u15", "youth"]);
    expect(one("ALL M/F")).toEqual(["u17", "youth"]);
    expect(one("AMATORI TUTTI")).toEqual(["amateur"]);
    expect(one("MU15/WU17")).toEqual(["u15", "u17", "youth"]);
    expect(one("GIOCOCICLISMO per NON tesserati da 5 a 12 anni di età")).toEqual(["u7", "u9", "u11", "u13", "kids", "youth"]);
    expect(one("Jedermensch-Rennen")).toEqual(["amateur"]);
  });
  it("reads a Slovak age range", () => {
    expect(one("Detské preteky 1 až 12 rokov")).toEqual(["u7", "u9", "u11", "u13", "kids", "youth"]);
  });
  it("still places nothing for fees and courses", () => {
    expect(one("Startgeld")).toEqual([]);
    expect(one("90 km MTB")).toEqual([]);
    expect(one("Early Bird")).toEqual([]);
  });

  it("reads Italian slash ranges and oltre bounds", () => {
    expect(one("18/29 anni")).toEqual(["junior", "amateur"]);
    expect(one("GENTLEMAN 1 50/54 anni")).toEqual(["masters"]);
    expect(one("Super G/A 60/64 anni")).toEqual(["masters"]);
    expect(one("Super G/B 65 ed oltre")).toEqual(["masters"]);
    expect(one("Woman A 19/39 anni")).toEqual(["amateur"]);
    expect(one("40 anni ed oltre")).toEqual(["masters"]);
    expect(one("75 anni oltre")).toEqual(["masters"]);
    expect(one("Quota entro il 31/10")).toEqual([]);
  });

  it("reads Polish age bounds", () => {
    expect(one("M2 poniżej 30 roku życia")).toEqual(["amateur"]);
    expect(one("K2 poniżej 35 lat")).toEqual(["amateur"]);
    expect(one("M7 71 lat i więcej")).toEqual(["masters"]);
    expect(one("M6 powyżej 59 lat")).toEqual(["masters"]);
    expect(one("Dzieci poniżej 15 lat")).toEqual(["u7", "u9", "u11", "u13", "u15", "kids", "youth"]);
  });

  it("reads coded-label plus bare numeric age bands without matching distances or dates", () => {
    expect(one("M3 30-39")).toEqual(["amateur"]);
    expect(one("K4 40-49")).toEqual(["masters"]);
    expect(one("Ž2: 40-59")).toEqual(["masters"]);
    expect(one("30-39 km")).toEqual([]);
    expect(one("Einsteiger 30-40 km")).toEqual([]);
    expect(one("20-30.05.2027")).toEqual([]);
    expect(one("Start 08:30-09:40")).toEqual([]);
  });
});

describe("Czech 'od … do …' ranges", () => {
  it("reads children from 10 to 15 without adding younger classes", () => {
    const ages = ageCategoriesFromList([{ name: "děti od 10 do 15 let – 200 Kč předem" }]);
    expect(ages).toContain("u15");
    expect(ages).not.toContain("u7");
    expect(ages).not.toContain("u9");
  });
});
