import { entryPrices, quoteContainsDate, verifyPracticalExtraction, type PracticalDocument } from "./practical-extraction";
import { mergePracticalDetails, practicalValueSchemas, type PracticalDetails } from "@/lib/practical-details";
import { firstDateIn } from "@/lib/watcher/registration-deadline";
import { fold } from "@/lib/text-match";

/** Public per-race programme tables: row-bound facts, without paying a model to copy them. */
type ProgrammeContext = { name: string; startDate: string; endDate?: string | null; knownVenue?: string };

export function practicalProgramme(doc: PracticalDocument, context: ProgrammeContext): PracticalDetails {
  return combinePracticalFindings(
    combinePracticalFindings(
      combinePracticalFindings(programmeRows(doc, context), keyValueProgramme(doc, context)),
      headedProgramme(doc, context),
    ),
    headedFees(doc, context),
  );
}

/** Also the short form a series table uses: "08.11.26 #2 crossmania in Strausberg". */
function statesRaceDay(line: string, day: string): boolean {
  if (quoteContainsDate(line, day)) return true;
  const [year, month, date] = day.split("-");
  return new RegExp(`(?<![\\d.])0?${Number(date)}\\.\\s*0?${Number(month)}\\.\\s*${year!.slice(2)}(?!\\d)`).test(line);
}

/** Race-specific PDF guides often have a title, not a "Race:" table cell. */
function headedProgramme(doc: PracticalDocument, context: ProgrammeContext): PracticalDetails {
  const lines = doc.text.split("\n").map(line => line.trim()).filter(Boolean);
  const head = lines.slice(0, 18).join("\n").slice(0, 500);
  if (!head.includes(context.startDate.slice(0, 4)) || !quoteContainsDate(head, context.startDate)) return {};
  const facts: Record<string, unknown> = {};
  const evidence = (value: unknown, quote: string) => ({ value, quote, source_url: doc.url, identity_quote: head, edition_quote: head, status: "current" });
  // A series document has one such line per round; only the one under this race's date is its organiser.
  const organizerLines = lines.flatMap((line, index) => /^(?:Pořadatel|Poradatel|Organiser|Organizer|Veranstalter|Usporiadateľ|Organizator)\s*:\s*/i.test(line) ? [index] : []);
  const organizerIndex = organizerLines.length === 1 ? organizerLines[0] : organizerLines.find(index => lines.slice(Math.max(0, index - 2), index).some(line => statesRaceDay(line, context.startDate)));
  if (organizerIndex !== undefined) {
    const organizer = lines[organizerIndex]!;
    const name = organizer.replace(/^[^:]+:\s*/, "").replace(/\s+\p{L}[\p{L}-]*\s*:.*$/u, "").trim();
    if (name.length > 1 && name.length <= 200) facts.organizer = evidence({ name }, organizer);
  }
  const venue = lines.find(line => /^(?:Místo konání|Miesto konania|Areál|Race venue|Veranstaltungsort|Miejsce zawodów|Luogo di gara)\s*:\s*/i.test(line));
  if (venue) {
    const name = venue.replace(/^[^:]+:\s*/, "").trim();
    if (name.length > 1 && name.length <= 200) facts.venue = evidence({ name, precision: "venue" }, venue);
  }
  const starts: { label: string; date: string; time: string; sourceQuote: string; sourceUrl: string }[] = [];
  let inProgramme = false, dayHeader = -1;
  for (const [index, line] of lines.entries()) {
    if (/^(?:Program|Časový harmonogram|Harmonogram|Schedule|Zeitplan|Programm|Programma|Horaire)\b/i.test(line)) inProgramme = true;
    if (!inProgramme) continue;
    const dateHeader = /^(?:Program|Časový harmonogram|Harmonogram|Schedule|Zeitplan|Programm|Programma|Horaire|V\s|On\s|Am\s|Saturday|Sunday|Friday|Samstag|Sonntag|Freitag)/i.test(line);
    if (dateHeader && /20\d{2}/.test(line)) {
      dayHeader = quoteContainsDate(line, context.startDate) ? index : -1;
      continue;
    }
    if (/^(?:Podmínky|Pravidla|Ceny|Prizes|Startovné|Racing fee|Vyhlášení výsledků|Zdravotní|Antidoping)[^:]{0,35}:\s/i.test(line)) { inProgramme = false; dayHeader = -1; continue; }
    if (dayHeader < 0) continue;
    const row = /^([01]?\d|2[0-3])[:.h]([0-5]\d)(?:\s*(?:[-–—]|to|bis)\s*([01]?\d|2[0-3])[:.h]([0-5]\d))?\s+(.{3,200})$/i.exec(line);
    if (!row) continue;
    if (/^(?:[-–—]|to|bis)\s*\d/i.test(row[5])) continue;
    if (row[3] && !/^(?:výdej čísel|pre[sz]ence|registrace|registrácia|registration|check[- ]?in|startnummernausgabe|anmeldung|odbiór numerów|ritiro pettorali)/i.test(row[5])) continue;
    if (row[3] && Number(row[3] + row[4]) <= Number(row[1] + row[2])) continue;
    const sourceQuote = !context.endDate || context.endDate === context.startDate ? line : lines.slice(dayHeader, index + 1).join("\n");
    if (sourceQuote.length > 1500) continue;
    starts.push({ label: row[5].split(/\s*\(/)[0].trim(), date: context.startDate, time: `${row[1].padStart(2, "0")}:${row[2]}`, sourceQuote, sourceUrl: doc.url });
  }
  if (starts.length) facts.schedule = evidence(starts, starts[0].sourceQuote);
  return verifyPracticalExtraction({ facts }, { ...context, documents: [doc] }).details;
}

const FEE_SECTION_HEAD = /^(?:#{1,4}\s*)?(?:\d+[.)]\s*)?(?:startovn[eé]|v[yý][sš]e startovn[eé]ho|cen[ií]k(?:\s+startovn[eé]ho)?|[sš]tartovn[eé]|entry fees?|registration fees?|startgeld|nenngeld|op[lł]at[ay] startow[ae]|wpisowe)(?!\p{L})/iu;
const FEE_SECTION_STOP = /^(?:#{1,4}\s*)?(?:\d+[.)]\s*)?(?:program|harmonogram|časový|casovy|parkov[aá]n[ií]|parking|kategorie|categories|trat[eě]|trasy|routes|ceny a v[yý]hry|prizes|odm[eě]ny|vyhl[aá][sš]en[ií]|zdravotn[ií]|antidoping|kontakt|contact|ubytov[aá]n[ií]|ob[cč]erstven[ií]|podm[ií]nky [uú][cč]asti|v[yý]sledky|results)(?!\p{L})/iu;

function parseColumnDeadline(cell: string, year: number, startDate: string): string | undefined {
  const folded = fold(cell);
  if (/\b(?:na miste|on site|vor ort|na miejscu|v den zavodu)\b/.test(folded)) return undefined;
  // For ranges like "1. 4. – 30. 4. 2027" or "od 1.4. do 30.4.", take the closing date after "do" / dash.
  const doPart = /\b(?:do|bis|until|to)\s+(.+)$/.exec(folded)?.[1]
    ?? /[-–—]\s*(\d{1,2}\.\s*\d{1,2}\.(?:\s*20\d{2})?)/.exec(folded)?.[1]
    ?? folded;
  const iso = firstDateIn(doPart, year);
  if (!iso) return undefined;
  // Allow Dec of previous year for early-bird, reject dates after race day.
  if (iso > startDate) return undefined;
  const isoYear = Number(iso.slice(0, 4));
  if (isoYear < year - 1 || isoYear > year) return undefined;
  return iso;
}

/**
 * Deterministic extraction of tiered fee tables and bulleted fee lists under explicit
 * "Startovné / Entry fee / Startgeld" headings, with per-tier `validUntil` deadlines.
 * All extracted rows pass through `verifyPracticalExtraction` for verbatim evidence checks.
 */
function headedFees(doc: PracticalDocument, context: ProgrammeContext): PracticalDetails {
  const lines = doc.text.split("\n").map(line => line.trim()).filter(Boolean);
  const year = Number(context.startDate.slice(0, 4));
  const head = lines.slice(0, 25).join("\n").slice(0, 600);
  const hasEdition = head.includes(String(year)) && (quoteContainsDate(head, context.startDate) || doc.text.includes(context.startDate) || lines.some(l => quoteContainsDate(l, context.startDate)));
  if (!hasEdition) return {};

  const fees: { label: string; amount: number; currency: string; validUntil?: string; sourceQuote: string; sourceUrl: string }[] = [];
  const docCurrency = entryPrices(doc.text)[0]?.currency;

  let inFeeSection = false;
  let sectionLinesLeft = 0;
  let tableHeader: { line: string; cols: { label: string; validUntil?: string }[] } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FEE_SECTION_HEAD.test(line)) {
      inFeeSection = true;
      sectionLinesLeft = 45;
      tableHeader = null;
      // The heading line itself may carry a single fee ("Startovné: 500 Kč do 30. 4. 2027").
      const headPrices = entryPrices(line);
      if (headPrices.length === 1) {
        const until = parseColumnDeadline(line, year, context.startDate);
        fees.push({ label: line.slice(0, 80).trim(), amount: headPrices[0]!.amount, currency: headPrices[0]!.currency, ...(until ? { validUntil: until } : {}), sourceQuote: line, sourceUrl: doc.url });
      }
      continue;
    }
    if (!inFeeSection) continue;
    if (--sectionLinesLeft <= 0 || (FEE_SECTION_STOP.test(line) && !entryPrices(line).length)) {
      inFeeSection = false;
      tableHeader = null;
      continue;
    }

    // Case 1: Pipe-delimited fee table
    if (line.includes("|")) {
      const cells = line.split("|").map(c => c.trim()).filter((_, idx, arr) => !(idx === 0 && arr[0] === "") && !(idx === arr.length - 1 && arr[arr.length - 1] === ""));
      if (cells.length >= 2 && cells.every(c => /^[-:]+$/.test(c))) continue; // markdown separator row
      const hasPrices = cells.some(c => entryPrices(c).length > 0);
      const hasDatesOrOnsite = cells.slice(1).some(c => Boolean(parseColumnDeadline(c, year, context.startDate)) || /\b(?:na m[ií]st[eě]|on[- ]?site|vor ort|online|p[rř]edem|startovn[eé]|cena)\b/i.test(c));
      if (!hasPrices && hasDatesOrOnsite && cells.length >= 2) {
        tableHeader = {
          line,
          cols: cells.map(c => ({ label: c, validUntil: parseColumnDeadline(c, year, context.startDate) })),
        };
        continue;
      }
      if (tableHeader && cells.length >= 2) {
        const rowLabel = cells[0]!;
        if (!rowLabel || rowLabel.length > 160) continue;
        for (let col = 1; col < Math.min(cells.length, tableHeader.cols.length); col++) {
          const cell = cells[col]!;
          const colInfo = tableHeader.cols[col]!;
          const prices = entryPrices(cell);
          const isFree = /\b(?:zdarma|free|gratis|kostenlos|bezplatn[eě]|0\s*(?:kč|kc|czk|eur|€))\b/i.test(cell);
          let amount: number | null = null;
          let currency: string | null = null;
          if (prices.length === 1) {
            amount = prices[0]!.amount;
            currency = prices[0]!.currency;
          } else if (isFree && docCurrency) {
            amount = 0;
            currency = docCurrency;
          } else if (!prices.length && docCurrency) {
            const bare = /^(\d{1,3}(?:[ \u00a0]\d{3})*|\d{2,5})(?:[,.]-)?$/.exec(cell);
            if (bare) {
              amount = Number(bare[1]!.replace(/\s/g, ""));
              currency = docCurrency;
            }
          }
          if (amount === null || !currency) continue;
          const label = rowLabel.slice(0, 190);
          // Use the exact line from the document as sourceQuote; tableHeaderSupportsDeadline verifies validUntil from the header above!
          fees.push({ label, amount, currency, ...(colInfo.validUntil ? { validUntil: colInfo.validUntil } : {}), sourceQuote: line, sourceUrl: doc.url });
        }
        continue;
      }
    } else {
      tableHeader = null;
    }

const FEE_PROSE_NOISE = /\b(?:poplatek|zmen[ai]t?\s+(?:volbu\s+)?trasy|preregistrac|ztrat[ay]\s+cip|doprovod|zaloh[au]|kauc[ei]|pokut[au]|storno|vratn[ae]|duplikat|nahradni\s+cislo|nahradnik|prevest|prevod|casomir|navysen|prirazk|priplatek|triko|tricko|dres|obed|strav|ubytovani|parkovani)\b/i;

    // Case 2: Bullet / line-based tiered fees ("do 31. 3. 2027: 800 Kč", "Trasa A: 700 Kč do 30. 4. 2027", "Děti: zdarma")
    const prices = entryPrices(line);
    if (prices.length === 1 && line.length <= 160 && !FEE_PROSE_NOISE.test(fold(line))) {
      const price = prices[0]!;
      const until = parseColumnDeadline(line, year, context.startDate);
      // Extract clean label before the price or colon
      const beforePrice = line.slice(0, price.index).replace(/^[-•*–—|]\s*/, "").replace(/[:–—|….\s-]+$/, "").trim();
      const label = (beforePrice.length >= 2 && beforePrice.length <= 160 ? beforePrice : line.replace(/^[-•*–—]\s*/, "").slice(0, 120)).trim();
      if (label.length >= 2) {
        fees.push({ label, amount: price.amount, currency: price.currency, ...(until ? { validUntil: until } : {}), sourceQuote: line, sourceUrl: doc.url });
      }
    } else if (prices.length === 0 && docCurrency && /\b(?:zdarma|free of charge|kostenlos|bezplatn[eě])\b/i.test(line) && line.length <= 180) {
      const cleaned = line.replace(/^[-•*–—]\s*/, "").trim();
      const label = cleaned.split(/[:–—-]/)[0]?.trim() ?? cleaned;
      if (label.length >= 2 && label.length <= 120) {
        fees.push({ label, amount: 0, currency: docCurrency, sourceQuote: line, sourceUrl: doc.url });
      }
    }
  }

  if (!fees.length) return {};
  const deduped = [...new Map(fees.map(f => [JSON.stringify([f.label, f.amount, f.currency, f.validUntil ?? null]), f])).values()].slice(0, 100);
  if (!practicalValueSchemas.fees.safeParse(deduped).success) return {};
  const editionLine = lines.find(l => quoteContainsDate(l, context.startDate)) ?? head;
  const facts = {
    fees: {
      value: deduped,
      source_url: doc.url,
      quote: deduped[0]!.sourceQuote,
      identity_quote: head,
      edition_quote: editionLine,
      status: "current",
    },
  };
  return verifyPracticalExtraction({ facts }, { ...context, documents: [doc] }).details;
}

/** Keep independent fields and route variants from every document. */
export function combinePracticalFindings(previous: PracticalDetails, incoming: PracticalDetails): PracticalDetails {
  const a = previous.schedule, b = incoming.schedule;
  if (a && b && a.value.length >= 3 && a.value.length === b.value.length) {
    const language = (rows: typeof a.value) => {
      const labels = rows.map(row => row.label).join(" ");
      if (/\b(?:WOMEN|MEN|CADET|JUNIOR)\b/.test(labels) && !/ŽÁ|MUŽ|ŽENY|JUNIOŘ/i.test(labels)) return "en";
      if (/ŽÁ|MUŽ|ŽENY|JUNIOŘ|KADETKY|KADETI/i.test(labels)) return "cs";
      return null;
    };
    const left = language(a.value), right = language(b.value);
    const frame = (rows: typeof a.value) => rows.map(row => `${row.date}|${row.time}`).sort().join("\n");
    // Complete translated programmes must not double every start. A new time,
    // same-language heats or an unknown language still retain separate evidence.
    if (left && right && left !== right && new URL(a.sourceUrl).hostname === new URL(b.sourceUrl).hostname && frame(a.value) === frame(b.value)) {
      const other = { ...incoming };
      delete other.schedule;
      incoming = other;
    }
  }
  return { ...previous, ...mergePracticalDetails(previous, incoming) };
}

function programmeRows(doc: PracticalDocument, context: ProgrammeContext): PracticalDetails {
  const lines = doc.text.split("\n").map(line => line.trim()).filter(Boolean);
  const head = lines.slice(0, 12).join("\n"), year = context.startDate.slice(0, 4);
  if (!new URL(doc.url).pathname.includes(year) || !head.includes(year) || !quoteContainsDate(head, context.startDate)) return {};
  const header = lines.findIndex(line => /trať|trat|route|course/i.test(line) && /start/i.test(line) && /startovn|fee|price/i.test(line) && line.includes("|"));
  if (header < 0) return {};
  const starts: unknown[] = [], fees: unknown[] = [], routes: unknown[] = [];
  const iso = (date: string) => { const [d, m, y] = date.split("."); return `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`; };
  for (const line of lines.slice(header + 1)) {
    const cells = line.split("|").map(cell => cell.trim());
    if (cells.length < 3 || !/^~?\d{1,2}:\d{2}(?::\d{2})?$/.test(cells[1])) continue;
    const [label, rawTime, prices] = cells;
    const evidence = { sourceQuote: line, sourceUrl: doc.url };
    if (!context.endDate || context.endDate === context.startDate) starts.push({ label, date: context.startDate, time: rawTime.replace("~", "").padStart(rawTime.includes(":", rawTime.indexOf(":") + 1) ? 8 : 5, "0"), approximate: rawTime.startsWith("~"), ...evidence });
    const tiers = [...prices.matchAll(/\b\d{1,2}\.\d{1,2}\.20\d{2}\b/g)];
    for (const [index, tier] of tiers.entries()) {
      const after = prices.slice(tier.index + tier[0].length, tiers[index + 1]?.index);
      const entries = entryPrices(after);
      if (entries.length !== 1) continue;
      const { amount, currency, index: amountIndex } = entries[0];
      if (amount > 0 && !after.slice(0, amountIndex).trim()) fees.push({ label, amount, currency, validUntil: iso(tier[0]), ...evidence });
    }
    const distance = label.match(/\b(\d+(?:[,.]\d+)?)\s*km\b/i);
    if (distance) routes.push({ name: label, distanceKm: Number(distance[1].replace(",", ".")), ...evidence });
  }
  const fields: Record<string, unknown> = {};
  const edition = lines.find(line => quoteContainsDate(line, context.startDate))!;
  for (const [field, values] of [["schedule", starts], ["fees", [...new Map(fees.map(row => { const f = row as { label:string;amount:number;currency:string;validUntil:string }; return [JSON.stringify([f.label,f.amount,f.currency,f.validUntil]),row]; })).values()]], ["routes", routes]] as const) {
    if (!values.length || !practicalValueSchemas[field].safeParse(values).success) continue;
    const first = values[0] as { sourceQuote: string };
    fields[field] = { value: values, source_url: doc.url, quote: first.sourceQuote, identity_quote: lines[0], edition_quote: edition, status: "current" };
  }
  return verifyPracticalExtraction({ facts: fields }, { ...context, documents: [doc] }).details;
}

/** Label/value tables and text need an explicit race line and nearby edition date.
 * A footer date, unrelated event, office address or children's start is not enough.
 */
function keyValueProgramme(doc: PracticalDocument, context: ProgrammeContext): PracticalDetails {
  const lines = doc.text.split("\n").map(line => line.trim()).filter(Boolean);
  const identityLabel = /^(?:Závod|Zavod|Race|Event|Veranstaltung)\s*[|:]/i;
  const organizerLabel = /^(?:Pořadatel|Poradatel|Organiser|Organizer|Veranstalter|Usporiadateľ|Organizator)\s*[|:]\s*/i;
  const startLabel = /^(?:Start|Štart)\s*[|:]\s*/i;
  const identityIndex = lines.findIndex(line => identityLabel.test(line));
  if (identityIndex < 0) return {};
  const nextIdentity = lines.slice(identityIndex + 1).findIndex(line => identityLabel.test(line));
  const block = lines.slice(identityIndex, nextIdentity >= 0 ? identityIndex + 1 + nextIdentity : identityIndex + 45);
  const dateIndex = block.findIndex(line => /^(?:Termín|Termin|Date|Datum)\s*[|:]/i.test(line) && quoteContainsDate(line, context.startDate));
  if (dateIndex < 1 || dateIndex > 6) return {};
  const identity = block[0], edition = block.slice(0, dateIndex + 1).join("\n");
  const facts: Record<string, unknown> = {};
  const evidence = (value: unknown, quote: string) => ({ value, quote, source_url: doc.url, identity_quote: identity, edition_quote: edition, status: "current" });
  const organizer = block.find(line => organizerLabel.test(line));
  if (organizer) {
    const name = organizer.replace(organizerLabel, "").trim();
    if (name.length <= 200 && name.length > 1) facts.organizer = evidence({ name }, organizer);
  }
  const starts = block.filter(line => startLabel.test(line)).flatMap(line => {
    const value = line.replace(startLabel, "").trim();
    const time = /\b(?:[01]?\d|2[0-3]):[0-5]\d(?::[0-5]\d)?\b/.exec(value);
    if (!time) return [];
    const beforeTime = value.slice(0, time.index);
    const date = /\b(?:20\d{2}-\d{2}-\d{2}|\d{1,2}\.\s*\d{1,2}\.\s*20\d{2})\b/.exec(beforeTime);
    // One explicit date before the first time binds that time to this edition.
    if (!date || !quoteContainsDate(date[0], context.startDate) || !/^\s*(?:ve?|at|um)?\s*$/i.test(beforeTime.slice(date.index + date[0].length))) return [];
    const label = beforeTime.slice(0, date.index).trim();
    if (!/start|štart/i.test(label) || label.length > 200) return [];
    return [{ label, date: context.startDate, time: time[0].padStart(time[0].length > 5 ? 8 : 5, "0"), sourceQuote: line, sourceUrl: doc.url }];
  });
  if (starts.length) facts.schedule = evidence(starts, starts[0].sourceQuote);
  return verifyPracticalExtraction({ facts }, { ...context, documents: [doc] }).details;
}
