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

  it("disallows JSON API routes while keeping /api/races.ics allowed under User-agent: *", async () => {
    const text = await GET().text();
    const wildcard = text.split(/\n\n+/).find((s) => s.includes("User-agent: *")) ?? "";
    const lines = wildcard.split("\n");
    const disallowApiIdx = lines.indexOf("Disallow: /api/");

    expect(disallowApiIdx).toBeGreaterThan(-1);
    expect(lines).not.toContain("Allow: /api/events");
    expect(lines).not.toContain("Allow: /api/series");
    const icsIdx = lines.indexOf("Allow: /api/races.ics");
    expect(icsIdx).toBeGreaterThan(-1);
    expect(icsIdx).toBeLessThan(disallowApiIdx);
  });

  it("blocks high-volume non-referring bots", async () => {
    const text = await GET().text();
    for (const bot of ["meta-externalagent", "ExaSearchBot", "ExaSearchBot-Images", "Bytespider"]) {
      expect(text).toContain(`User-agent: ${bot}\nDisallow: /`);
    }
  });
});
