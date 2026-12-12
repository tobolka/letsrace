import { describe, expect, it } from "vitest";
import {
  findRegulationsUrl,
  isRegulationsUrl,
  preferRegulationsUrl,
} from "@/lib/watcher/regulations-url";

describe("regulations / propozice links", () => {
  it("reads an icon's accessible name and prioritizes the technical guide over an unlabeled PDF", () => {
    const html = '<a href="/other.pdf"></a><a href="https://files.example/16221da1.pdf" aria-label="Technical Guide Emser Steinbock 2026.pdf"><img src="icon.png"></a>';
    expect(findRegulationsUrl("https://club.example/", html)).toBe("https://files.example/16221da1.pdf");
  });
  it("recognizes pages and PDFs", () => {
    expect(isRegulationsUrl("https://vangillerncup.cz/wordpress/propozice/")).toBe(true);
    expect(isRegulationsUrl("https://example.cz/wp-content/uploads/2026/propozice-2026.pdf")).toBe(
      true,
    );
    expect(isRegulationsUrl("https://club.de/ausschreibung-2026.pdf")).toBe(true);
    expect(isRegulationsUrl("https://www.pohardrahanskevrchoviny.cz/rozpis/")).toBe(true);
    expect(isRegulationsUrl("https://example.cz/online-prihlasky/")).toBe(false);
    expect(isRegulationsUrl("https://mtbs.cz/clanek/propozice")).toBe(false);
    expect(isRegulationsUrl("https://www.radmarathon.at/termine/ausschreibung.pdf")).toBe(false);
  });

  it("picks a labelled page or PDF from a club homepage", () => {
    const html = `
      <a href="/online-prihlasky/">On-line přihlášky</a>
      <a href="/kategorie/">Rozpis kategorií a propozice</a>
      <a href="/vysledky/">Výsledky</a>
    `;
    expect(findRegulationsUrl("https://www.k-koren.cz/", html)).toBe(
      "https://www.k-koren.cz/kategorie/",
    );

    const pdfHtml = `
      <a href="https://club.cz/startlist">Startovka</a>
      <a href="/files/propozice-2026.pdf">Propozice (PDF)</a>
    `;
    expect(findRegulationsUrl("https://club.cz/", pdfHtml)).toBe(
      "https://club.cz/files/propozice-2026.pdf",
    );
  });

  it("skips privacy pages and homepage self-links labelled propozice", () => {
    const gdpr = `
      <a href="/prohlaseni-o-ochrane-osobnich-udaju/">Pravidla ochrany osobních údajů</a>
      <a href="/files/propozice-2026.pdf">Propozice</a>
    `;
    expect(findRegulationsUrl("https://bikeceladna.cz/", gdpr)).toBe(
      "https://bikeceladna.cz/files/propozice-2026.pdf",
    );

    const self = `<a href="/">Propozice</a><a href="/prihlasky/">Přihlášky</a>`;
    expect(findRegulationsUrl("https://www.spokemaraton.cz/", self)).toBeNull();
  });

  it("does not guess on a calendar with many different PDFs", () => {
    const html = `
      <a href="/r1.pdf">R1</a>
      <a href="/r2.pdf">R2</a>
      <a href="/r3.pdf">R3</a>
      <a href="/r4.pdf">R4</a>
    `;
    expect(findRegulationsUrl("https://cup.cz/kalendar/", html)).toBeNull();
  });

  it("keeps an existing PDF over a later HTML page", () => {
    expect(
      preferRegulationsUrl(
        "https://club.cz/propozice",
        "https://club.cz/files/propozice.pdf",
      ),
    ).toBe("https://club.cz/files/propozice.pdf");
  });

  it("rejects leaked Volyňský triathlon propozice on unrelated races", () => {
    expect(isRegulationsUrl("https://volynskytriatlon.cz/propozice-zavodu/")).toBe(false);
    expect(
      preferRegulationsUrl(
        "https://www.ctauthorcup.cz/propozice-trasy/",
        "https://volynskytriatlon.cz/propozice-zavodu/",
      ),
    ).toBe("https://www.ctauthorcup.cz/propozice-trasy/");
    expect(preferRegulationsUrl(null, "https://volynskytriatlon.cz/propozice-zavodu/")).toBeNull();
  });
});

describe("shared navigation and unrelated files in race pages", () => {
  it.each([
    "https://www.dsergebnis.de/ausschreibungen-rad-net/",
    "https://www.czechcyclingfederation.com/wp-content/uploads/2021/03/CSC-manual-znacky.pdf",
    "https://www.sportchallenge.cz/dokumenty/ZarukaElektromobilita.pdf",
    "https://www.roadcycling.cz/shared/clanky/42697/RoadCup_2027_kalend%C3%A1%C5%99.pdf",
    "https://club.de/2027/Ergebnisse_2027.pdf?dl=1",
  ])("rejects %s even with a misleading link label", url => {
    expect(isRegulationsUrl(url)).toBe(false);
    expect(findRegulationsUrl("https://club.de/", `<a href="${url}">Ausschreibung</a>`)).toBeNull();
    expect(preferRegulationsUrl(url, null)).toBeNull();
  });
  it("requires a clue before inferring regulations from a same-host PDF", () => {
    expect(findRegulationsUrl("https://club.cz/", '<a href="/abc.pdf">Kontakty</a>')).toBeNull();
    expect(findRegulationsUrl("https://club.cz/", '<a href="/abc.pdf">Propozície</a>')).toBe("https://club.cz/abc.pdf");
    expect(findRegulationsUrl("https://club.cz/", '<a href="/regulations.pdf">English</a>')).toBe("https://club.cz/regulations.pdf");
    expect(findRegulationsUrl("https://club.cz/", '<a href="/kalendar/abc.pdf">Propozice</a>')).toBe("https://club.cz/kalendar/abc.pdf");
  });
});
