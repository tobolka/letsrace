import { EUROPE_COUNTRY_CODES } from "@/lib/geo/europe";

const fold = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const labels = new Map<string, string>([["czech republic", "CZ"], ["uk", "GB"], ["great britain", "GB"]]);
for (const code of EUROPE_COUNTRY_CODES) {
  labels.set(code.toLowerCase(), code);
  for (const locale of ["en", "cs", "sk", "de", "pl", "it", "fr"]) {
    labels.set(fold(new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code), code);
  }
}

/** Exact country assertions only; never scan footers or match a town substring. */
export function countryFromLabel(value: string | null | undefined): string | undefined {
  return labels.get(fold(value ?? ""));
}

/**
 * Two-letter Italian province codes (sigle automobilistiche). Many collide
 * with European ISO-2 country codes (PT=Pistoia, LU=Lucca, MC=Macerata,
 * BG=Bergamo, FR=Frosinone, VA=Varese, AT=Asti, CH=Chieti, CZ=Catanzaro, ...).
 */
export const ITALIAN_PROVINCE_CODES = new Set([
  "AG", "AL", "AN", "AO", "AP", "AQ", "AR", "AT", "AV",
  "BA", "BG", "BI", "BL", "BN", "BO", "BR", "BS", "BT", "BZ",
  "CA", "CB", "CE", "CH", "CL", "CN", "CO", "CR", "CS", "CT", "CZ",
  "EN", "FC", "FE", "FG", "FI", "FM", "FO", "FR",
  "GE", "GO", "GR",
  "IM", "IS",
  "KR",
  "LC", "LE", "LI", "LO", "LT", "LU",
  "MB", "MC", "ME", "MI", "MN", "MO", "MS", "MT",
  "NA", "NO", "NU",
  "OR",
  "PA", "PC", "PD", "PE", "PG", "PI", "PN", "PO", "PR", "PS", "PT", "PU", "PV", "PZ",
  "RA", "RC", "RE", "RG", "RI", "RM", "RN", "RO",
  "SA", "SI", "SO", "SP", "SR", "SS", "SU", "SV",
  "TA", "TE", "TN", "TO", "TP", "TR", "TS", "TV",
  "UD",
  "VA", "VB", "VC", "VE", "VI", "VR", "VT", "VV",
]);

/** A federation's country is not the venue's when the row explicitly says (DE). */
export function countryFromVenue(
  value: string | null | undefined,
  countryHint?: string | null,
): string | undefined {
  const code = value?.match(/[([]\s*([A-Z]{2})\s*[)\]]/)?.[1];
  if (!code) return undefined;
  if (countryHint?.trim().toUpperCase() === "IT" && ITALIAN_PROVINCE_CODES.has(code)) {
    return undefined;
  }
  return countryFromLabel(code);
}
