import { describe, expect, it } from "vitest";
import { asLocale, defaultLocale, messagesFor } from "@/lib/i18n/messages";

describe("asLocale and messagesFor", () => {
  it("accepts valid locales and rejects Object.prototype property names", () => {
    expect(asLocale("cs")).toBe("cs");
    expect(asLocale("en")).toBe("en");
    expect(asLocale("de")).toBe("de");
    expect(asLocale("toString")).toBe(defaultLocale);
    expect(asLocale("constructor")).toBe(defaultLocale);
    expect(asLocale("__proto__")).toBe(defaultLocale);
    expect(asLocale("valueOf")).toBe(defaultLocale);

    expect(typeof messagesFor("toString").unsubTitle).toBe("string");
    expect(typeof messagesFor("constructor").unsubTitle).toBe("string");
  });
});
