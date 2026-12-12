import { describe, expect, it } from "vitest";
import { extractCssMediaCandidates, extractSameOriginStylesheetUrls } from "@/lib/catalog/css-media";
import { extractOfficialWebsiteFromPortalHtml } from "@/lib/catalog/portal-official-website";
import { fetchPageMedia } from "@/lib/catalog/site-media";
import { isRegistrationPlatformUrl } from "@/lib/watcher/registration-url";

// Trimmed from https://jicinska50.cz/theme/JC50/style.css (2026-12-12).
const JICINSKA_CSS = `
body {height: 100%; background:#d1d2d4 url(images/bg.png_) top repeat-x;}
#hlavicka_index {margin-bottom:-190px; width:1000px; height:375px; background:#ffffff url(/data/uploads/images/jc50_dek_27.jpg) left top no-repeat;}
#hlavicka_ostatni {width:1000px; height:171px;  background:url(/data/uploads/images/header_logo26.png) left top no-repeat;}
#leve-menu  li {height:25px;background:url(images/menu_back.png) left top repeat-x;}
#header {position:relative;height:105px;background:#000000 url(images/back_header.png) left top repeat-x; }
.sponsors .logo { background-image: url(/img/sponsor-logo.png); }
@font-face { font-family: X; src: url(/fonts/x.woff2); }
`;

const SPORTCHALLENGE_HTML = `<html><body>
<table><tbody>
<tr><td>termín</td><td>22.05.2027</td></tr>
<tr><td>místo</td><td>Jičín</td></tr>
<tr><td>web akce</td><td><a href='http://www.jicinska50.cz' target='_blank'>http://www.jicinska50.cz</a></td></tr>
<tr><td>obchodní podmínky</td><td><a href='https://www.sportchallenge.cz/cz/obchodni-podminky'>zde</a></td></tr>
</tbody></table>
<a class="linkComgate" href="https://www.comgate.cz/cz/platebni-brana"></a>
<img src="/img/icons/2b/mtb.png">
</body></html>`;

describe("stylesheet media", () => {
  it("finds the logo and header photo old sites draw in CSS, skipping tiles and sponsors", () => {
    const out = extractCssMediaCandidates(JICINSKA_CSS, "https://jicinska50.cz/theme/JC50/style.css");
    expect(out.iconUrls).toEqual(["https://jicinska50.cz/data/uploads/images/header_logo26.png"]);
    expect(out.ogImageUrls).toEqual(["https://jicinska50.cz/data/uploads/images/jc50_dek_27.jpg"]);
  });

  it("resolves relative URLs against the stylesheet", () => {
    const out = extractCssMediaCandidates(".site-logo{background:url('img/logo.svg') no-repeat}", "https://example.com/theme/style.css");
    expect(out.iconUrls).toEqual(["https://example.com/theme/img/logo.svg"]);
  });

  it("reads only the site's own stylesheets", () => {
    const html = `<link rel="stylesheet" href="https://jicinska50.cz/theme/JC50/style.css">
      <link rel="stylesheet" href="http://fonts.googleapis.com/css?family=Source+Sans+Pro">
      <link rel="stylesheet" href="/css/bootstrap.min.css">`;
    expect(extractSameOriginStylesheetUrls(html, "https://www.jicinska50.cz/")).toEqual([
      "https://jicinska50.cz/theme/JC50/style.css",
    ]);
  });
});

describe("official website on a registration portal", () => {
  it("treats Sportchallenge and Winningtime as registration portals", () => {
    expect(isRegistrationPlatformUrl("https://www.sportchallenge.cz/cz/jicinska50/2027")).toBe(true);
    expect(isRegistrationPlatformUrl("https://iscrizioni.winningtime.it/race/123")).toBe(true);
  });

  it("follows the 'web akce' row, not payment or terms links", () => {
    expect(extractOfficialWebsiteFromPortalHtml(SPORTCHALLENGE_HTML, "https://www.sportchallenge.cz/cz/jicinska50/2027")).toBe(
      "http://www.jicinska50.cz/",
    );
  });

  it("returns nothing without a website signal", () => {
    const html = `<p>Partner: <a href="https://bike-shop.cz/">bike-shop</a></p><a href="https://www.facebook.com/race">FB</a>`;
    expect(extractOfficialWebsiteFromPortalHtml(html, "https://www.sportchallenge.cz/cz/x/2027")).toBeNull();
  });

  it("takes media from the race's own site and reports it as the better main link", async () => {
    const pages: Record<string, { type: string; body: string }> = {
      "https://www.sportchallenge.cz/cz/jicinska50/2027": { type: "text/html", body: SPORTCHALLENGE_HTML },
      "https://www.jicinska50.cz/": {
        type: "text/html",
        body: `<html><head><link rel="stylesheet" href="https://jicinska50.cz/theme/JC50/style.css"></head><body><div id="header"><h1>Jičínská 50</h1></div></body></html>`,
      },
      "https://jicinska50.cz/theme/JC50/style.css": { type: "text/css", body: JICINSKA_CSS },
    };
    const fetcher = (async (url: string, init?: { method?: string }) => {
      const page = pages[url];
      if (page) return new Response(init?.method === "HEAD" ? null : page.body, { status: 200, headers: { "content-type": page.type } });
      if (/\.(png|jpg)$/.test(url)) {
        return new Response(null, { status: 200, headers: { "content-type": url.endsWith(".png") ? "image/png" : "image/jpeg", "content-length": "40000" } });
      }
      return new Response("", { status: 404 });
    }) as unknown as Parameters<typeof fetchPageMedia>[3] extends { fetcher?: infer F } | undefined ? F : never;

    const out = await fetchPageMedia("https://www.sportchallenge.cz/cz/jicinska50/2027", true, true, { fetcher });
    expect(out).toEqual({
      status: "ok",
      ogImageUrl: "https://jicinska50.cz/data/uploads/images/jc50_dek_27.jpg",
      iconUrl: "https://jicinska50.cz/data/uploads/images/header_logo26.png",
      officialWebsite: "https://www.jicinska50.cz/",
    });
  });
});
