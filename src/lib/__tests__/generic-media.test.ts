import { describe, expect, it, vi } from "vitest";
import { genericMediaSha256Reason, genericMediaReason, isGenericMediaUrl, isLogoFile } from "@/lib/catalog/generic-media";
import { isPlaceholderMediaUrl, verifyImageUrl } from "@/lib/catalog/site-media";

describe("isGenericMediaUrl: site-builder defaults", () => {
  it("blocks the Webnode default icon on any Webnode site (the owner's example)", () => {
    expect(isGenericMediaUrl("https://bmx-litomerice.webnode.cz/favicon16.svg")).toBe(true);
    expect(isGenericMediaUrl("https://okolo-stejskala.webnode.cz/favicon16.svg")).toBe(true);
    expect(isGenericMediaUrl("https://drhlensky-triatlon.webnode.cz/favicon16.svg?v=2")).toBe(true);
  });

  it("blocks the Webnode default served from the Webnode image CDN, but not that CDN's uploads", () => {
    expect(isGenericMediaUrl("https://duyn491kcolsw.cloudfront.net/files/2s/2sd/2sd9d9.ico?ph=ec2364fbf3")).toBe(true);
    expect(isGenericMediaUrl("https://duyn491kcolsw.cloudfront.net/files/1q/1qa/1qa64q.ico?ph=81d8bb153b")).toBe(false);
  });

  it("keeps a club's own Webnode upload (served from the Webnode CDN, not the default path)", () => {
    expect(isGenericMediaUrl("https://a799770ec4.clvaw-cdnwnd.com/8c5a8b71400afa0265a17684fed3ad31/200002289-a4b15a4b18/logo.ico?ph=a799770ec4")).toBe(false);
    expect(isGenericMediaUrl("https://clubsite.webnode.cz/favicon16.svg/uploaded.svg")).toBe(false);
    expect(isGenericMediaUrl("https://clubsite.webnode.cz/images/favicon16.svg")).toBe(false);
  });

  it("blocks the Wix default favicon and keeps Wix user media", () => {
    expect(isGenericMediaUrl("https://static.parastorage.com/client/pfavico.ico")).toBe(true);
    expect(isGenericMediaUrl("https://static.wixstatic.com/media/692282_071c3f08655b472eba65b53115b39ff9%7Emv2.png/v1/fill/w_180%2Ch_180/logo.png")).toBe(false);
  });

  it("blocks the WordPress.com default W icon and the IONOS empty placeholder", () => {
    expect(isGenericMediaUrl("https://s0.wp.com/i/webclip.png")).toBe(true);
    expect(isGenericMediaUrl("https://cdn.website-start.de/favicon.ico")).toBe(true);
    expect(isGenericMediaUrl("https://club.wordpress.com/wp-content/uploads/2024/logo.png")).toBe(false);
  });

  it("keeps a club's own favicon on its own site, even when it is an ico", () => {
    expect(isGenericMediaUrl("https://www.aramuc.de/sites/default/files/favicon.ico")).toBe(false);
    expect(isGenericMediaUrl("https://www.cyklistikaszc.sk/images/favicon.ico")).toBe(false);
  });
});

describe("isGenericMediaUrl: platforms where the race is only a hosted profile", () => {
  it("blocks the platform's own icon and share image", () => {
    expect(genericMediaReason("https://radgate.de/apple-touch-icon.png")).toMatch(/RadGate/);
    expect(genericMediaReason("https://radgate.de/og-default.png")).toMatch(/RadGate/);
    expect(genericMediaReason("https://www.endu.net/apple-touch-icon.png")).toMatch(/ENDU/);
    expect(genericMediaReason("https://uci-competition.tech.uci.ch/icons/favicon-32x32.png")).toMatch(/UCI/);
    expect(genericMediaReason("https://members.federciclismo.it/css/img/favicon-300x300.png")).toMatch(/Federation/);
    expect(genericMediaReason("https://racetime.sk/assets/img/stopwatch.png")).toMatch(/RaceTime/);
    expect(genericMediaReason("https://racetime.sk/assets/img/default.jpg")).toMatch(/RaceTime/);
    expect(genericMediaReason("https://iscrizioni.winningtime.it/icon.svg?22576ed5f8192276")).toMatch(/Winningtime/);
    // slowUp runs its own days: its icon is the event's own brand, not a platform's.
    expect(genericMediaReason("https://www.slowup.ch/.resources/slowup-web/webresources/assets/favicon.png")).toBeNull();
    expect(genericMediaReason("https://www.swiss-cycling.ch/app/uploads/2021/05/Swiss_Cycling_Logo_CMYK.jpg")).toMatch(/Swiss Cycling/);
    expect(genericMediaReason("https://cyclingaustria.at/images/Design/apple-touch-icon.png")).toMatch(/Cycling Austria/);
    expect(genericMediaReason("https://bikeboard.at/favicon.ico")).toMatch(/bikeboard/);
  });

  it("keeps a race's own pages and images on the same platform host", () => {
    expect(isGenericMediaUrl("https://radgate.de/images/race-2027/poster.jpg")).toBe(false);
    expect(isGenericMediaUrl("https://members.federciclismo.it/race/detail/183280/logo.png")).toBe(false);
    expect(isGenericMediaUrl("https://racetime.sk/uploads/plagaty/cergovska-retaz-2027.png")).toBe(false);
    expect(isGenericMediaUrl("https://www.swiss-cycling.ch/app/uploads/2024/05/race-poster.jpg")).toBe(false);
  });

  it("keeps ordinary race images and returns no reason for them", () => {
    expect(genericMediaReason("https://www.pzkol.pl/apple-icon-152x152.png")).toBeNull();
    expect(genericMediaReason("https://www.ucicyclocrossworldcup.com/build/images/icons/apple-icon-180x180.5929bc43.png")).toBeNull();
    expect(genericMediaReason("not a url")).toBeNull();
    expect(genericMediaReason(null)).toBeNull();
  });
});

describe("genericMediaSha256Reason", () => {
  it("recognises the known default files by their SHA-256, in any letter case", () => {
    expect(genericMediaSha256Reason("33c1436f8c40ca2582d091c449fccc34ed9bf73f02526c5fdef44f4f06c6321b")).toMatch(/Wix/);
    expect(genericMediaSha256Reason("C9BD23202FC42A7C687E721EA28B8D0D50837903F0EBC3E6EC75A7FECABC364B")).toMatch(/Webnode/);
    expect(genericMediaSha256Reason("0".repeat(64))).toBeNull();
    expect(genericMediaSha256Reason(null)).toBeNull();
  });
});

describe("the collector uses the same check", () => {
  it("rejects a generic URL as a placeholder, so extraction never picks it again", () => {
    expect(isPlaceholderMediaUrl("https://bmx-litomerice.webnode.cz/favicon16.svg")).toBe(true);
    expect(isPlaceholderMediaUrl("https://static.parastorage.com/client/pfavico.ico")).toBe(true);
    expect(isPlaceholderMediaUrl("https://a799770ec4.clvaw-cdnwnd.com/8c5a/logo.png")).toBe(false);
  });

  it("does not fetch a generic URL at all", async () => {
    const fetcher = vi.fn();
    await expect(
      verifyImageUrl("https://bmx-litomerice.webnode.cz/favicon16.svg", { fetcher: fetcher as never }),
    ).resolves.toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("reads a small favicon.ico's bytes and keeps it when they are not a known default", async () => {
    const bytes = new Uint8Array(1150).fill(7);
    const fetcher = vi.fn(async (_url: string, opts: { method: string }) =>
      opts.method === "HEAD"
        ? new Response(null, { status: 200, headers: { "content-type": "image/x-icon", "content-length": "1150" } })
        : new Response(bytes, { status: 200, headers: { "content-type": "image/x-icon", "content-length": "1150" } }),
    );
    await expect(
      verifyImageUrl("https://club.example.cz/favicon.ico", { fetcher: fetcher as never }),
    ).resolves.toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

it("recognises logo filenames without ruling out photos from a logo directory", () => {
  expect(isLogoFile("https://rsv-finsterwalde.de/wp-content/uploads/2026/02/Logo_weiss.png")).toBe(true);
  expect(isLogoFile("https://example.org/logo/peloton.jpg?logo=1")).toBe(false);
});
