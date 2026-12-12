/**
 * Documents that never describe one race. Shared by the watcher, the practical
 * reader and the Mac's CommonJS publication scripts, so keep this dependency-free.
 * Match the file, not its parent folders (a calendar can host genuine guides).
 */
export function isNonRegulationDocument(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const url = new URL(raw);
    const path = decodeURIComponent(url.pathname).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\/+$/, "");
    if (/(?:^|\.)dsergebnis\.de$/i.test(url.hostname) && path === "/ausschreibungen-rad-net") return true;
    const file = path.split("/").pop() ?? "";
    if (!/\.(?:pdf|docx?)$/.test(file)) return false;
    return /(?:^|[-_ .])(?:zavody[-_ ]?bodovani|manual[-_ ]?znacky|brand[-_ ]?(?:manual|guidelines)|zaruka[-_ ]?elektromobilita|start[-_ ]?list(?:e|a)?|startovni[-_ ]?listina|vysledky|ergebnisse|wyniki|results)(?:[-_ .]|$)/.test(file)
      || /(?:^|[-_ .])(?:kalendar|kalender|calendar|calendario|kalendarz)(?:[-_ ]?20\d\d)?\.(?:pdf|docx?)$/.test(file);
  } catch {
    return false;
  }
}
