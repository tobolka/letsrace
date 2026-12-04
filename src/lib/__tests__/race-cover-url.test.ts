import { describe, expect, it } from "vitest";
import { raceCoverUrl } from "@/lib/events";

const photo = "https://example.cz/hero.webp";
const logo = "https://cdn.example.cz/logo.svg";

describe("raceCoverUrl", () => {
  it("takes the series photo when the race has no image", () => {
    expect(raceCoverUrl(null, photo, logo)).toBe(photo);
  });
  it("replaces a race image that is only the series logo", () => {
    expect(raceCoverUrl(logo, photo, logo)).toBe(photo);
    expect(raceCoverUrl("https://x.cz/other-logo.svg?v=2", photo, null)).toBe(photo);
  });
  it("keeps the logo when the series has no photo", () => {
    expect(raceCoverUrl(logo, null, logo)).toBe(logo);
  });
  it("keeps the race's own photo", () => {
    expect(raceCoverUrl("https://x.cz/race.jpg", photo, logo)).toBe("https://x.cz/race.jpg");
  });
});
