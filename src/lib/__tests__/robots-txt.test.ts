import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/seo", () => ({ getSiteUrl: () => "https://letsrace.cz" }));

import { GET } from "@/app/robots.txt/route";

describe("GET /robots.txt", () => {
  it("disallows /race-card/ and filter query params under both * and OAI-SearchBot", async () => {
    const res = GET();
    const text = await res.text();
    const sections = text.split(/\n\n+/);
    const wildcard = sections.find((s) => s.includes("User-agent: *")) ?? "";
    const oai = sections.find((s) => s.includes("User-agent: OAI-SearchBot")) ?? "";

    for (const rule of [
      "Disallow: /race-card/",
      "Disallow: /*?*country=",
      "Disallow: /*?*dateFrom=",
      "Disallow: /*?*west=",
      "Disallow: /*?*q=",
    ]) {
      expect(wildcard).toContain(rule);
      expect(oai).toContain(rule);
    }
  });

  it("blocks high-volume non-referring bots", async () => {
    const text = await GET().text();
    for (const bot of ["meta-externalagent", "ExaSearchBot", "ExaSearchBot-Images", "Bytespider"]) {
      expect(text).toContain(`User-agent: ${bot}\nDisallow: /`);
    }
  });
});
