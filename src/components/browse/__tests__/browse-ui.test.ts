import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as cheerio from "cheerio";
import { describe, expect, it, vi } from "vitest";
import { BrowseHeader, type Crumb } from "@/components/browse/browse-ui";

vi.mock("next/link", () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode; [key: string]: unknown }) =>
    createElement("a", { href, ...props }, children),
}));

function renderHeader(crumbs: Crumb[]) {
  const html = renderToStaticMarkup(createElement(BrowseHeader, { locale: "en", crumbs }));
  return cheerio.load(html);
}

describe("BrowseHeader breadcrumbs", () => {
  it("renders the trailing current-page crumb as BreadcrumbPage without dropping it", () => {
    const $ = renderHeader([
      { label: "Browse", href: "/en/c" },
      { label: "Czechia", href: "/en/c/cz" },
      { label: "Grand Prix Praha" },
    ]);

    const items = $('[data-slot="breadcrumb-item"]');
    expect(items).toHaveLength(3);

    const links = $('[data-slot="breadcrumb-link"]');
    expect(links).toHaveLength(2);
    expect(links.eq(0).text()).toBe("Browse");
    expect(links.eq(0).attr("href")).toBe("/en/c");
    expect(links.eq(1).text()).toBe("Czechia");
    expect(links.eq(1).attr("href")).toBe("/en/c/cz");

    const page = $('[data-slot="breadcrumb-page"]');
    expect(page).toHaveLength(1);
    expect(page.attr("aria-current")).toBe("page");
    expect(page.text()).toBe("Grand Prix Praha");
  });

  it("renders a single non-clickable crumb and omits breadcrumbs when empty", () => {
    const single = renderHeader([{ label: "Browse" }]);
    expect(single('[data-slot="breadcrumb"]')).toHaveLength(1);
    expect(single('[data-slot="breadcrumb-page"]').attr("aria-current")).toBe("page");
    expect(single('[data-slot="breadcrumb-page"]').text()).toBe("Browse");

    const empty = renderHeader([]);
    expect(empty('[data-slot="breadcrumb"]')).toHaveLength(0);
  });

  it("keeps BreadcrumbList single-line with flex-nowrap and overflow-hidden", () => {
    const $ = renderHeader([
      { label: "Browse", href: "/en/c" },
      { label: "Grand Prix Praha" },
    ]);

    const listClasses = ($('[data-slot="breadcrumb-list"]').attr("class") ?? "").split(/\s+/);
    expect(listClasses).toContain("flex-nowrap");
    expect(listClasses).toContain("overflow-hidden");
    expect(listClasses).not.toContain("flex-wrap");
  });

  it("applies shrinkable and non-shrinkable classes across prefix, series, race, and separators", () => {
    const seriesName = "Very Long National Mountain Bike Cup Series";
    const raceName = "Extremely Long Championship Race Name Edition";
    const $ = renderHeader([
      { label: "Browse", href: "/en/c" },
      { label: "Czechia", href: "/en/c/cz" },
      { label: "MTB", href: "/en/c/cz/mtb" },
      { label: seriesName, href: "/en/series/long-cup", shrink: true },
      { label: raceName },
    ]);

    const items = $('[data-slot="breadcrumb-item"]');
    expect(items).toHaveLength(5);

    // Non-shrinkable taxonomy prefixes
    for (const idx of [0, 1, 2]) {
      const itemClasses = (items.eq(idx).attr("class") ?? "").split(/\s+/);
      expect(itemClasses).toContain("min-w-0");
      expect(itemClasses).toContain("shrink-0");
      expect(itemClasses).toContain("max-w-[30vw]");
      expect(itemClasses).toContain("sm:max-w-none");

      const link = items.eq(idx).find('[data-slot="breadcrumb-link"]');
      expect((link.attr("class") ?? "").split(/\s+/)).toContain("truncate");
      expect(link.attr("title")).toBe(link.text());
    }

    // Intermediate shrink: true crumb (Series)
    const seriesClasses = (items.eq(3).attr("class") ?? "").split(/\s+/);
    expect(seriesClasses).toContain("min-w-0");
    expect(seriesClasses).not.toContain("shrink-0");
    const seriesLink = items.eq(3).find('[data-slot="breadcrumb-link"]');
    expect((seriesLink.attr("class") ?? "").split(/\s+/)).toContain("truncate");
    expect(seriesLink.attr("title")).toBe(seriesName);

    // Final crumb (Race)
    const raceClasses = (items.eq(4).attr("class") ?? "").split(/\s+/);
    expect(raceClasses).toContain("min-w-0");
    expect(raceClasses).not.toContain("shrink-0");
    const racePage = items.eq(4).find('[data-slot="breadcrumb-page"]');
    expect((racePage.attr("class") ?? "").split(/\s+/)).toContain("truncate");
    expect(racePage.attr("title")).toBe(raceName);
    expect(racePage.attr("aria-current")).toBe("page");

    // Separators stay shrink-0
    const separators = $('[data-slot="breadcrumb-separator"]');
    expect(separators).toHaveLength(4);
    separators.each((_, el) => {
      expect(($(el).attr("class") ?? "").split(/\s+/)).toContain("shrink-0");
    });
  });
});
