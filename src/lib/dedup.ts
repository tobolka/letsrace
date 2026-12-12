import { raceIdentityName } from "@/lib/race-identity-name";
import { normalizeName } from "@/lib/domain";
import { disciplineFamily } from "@/lib/taxonomy";
import { looksLikeTextFragment } from "@/lib/text";

/** Haversine distance in km */
export function distanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/** Known series / cup aliases → stable token for matching across languages. */
const SERIES_ALIAS_RULES: { re: RegExp; token: string }[] = [
  {
    re: /\b(cesky\s*pohar|cesky\s*pohar\s*mtb|czech\s*mtb\s*cup|czech\s*cup|cp\s*mtb|[cč]p\s*mtb)\b/i,
    token: "series:cesky_pohar_mtb",
  },
  { re: /\bprima\s*cup\b/i, token: "series:prima_cup" },
  { re: /\btalent\s*cup\b|\btalentcup\b/i, token: "series:talent_cup" },
  { re: /\bmtb\s*biatlon\b/i, token: "series:mtb_biatlon" },
  { re: /\bkolo\s*pro\b|\bkolopro\b/i, token: "series:kolopro" },
  { re: /\bjunior\s*cup\b/i, token: "series:junior_cup" },
  { re: /\byoungsters\s*cup\b|\bayc\b/i, token: "series:youngsters_cup" },
  { re: /\bmountainbike\s*liga\b|\bml-?austria\b/i, token: "series:mountainbike_liga" },
  { re: /\bsportklasse\s*cup\b|\baustria\s*amateur\s*cup\b|\bmtb\s*amateur\s*cup\b|\bamateur\s*cup\b/i, token: "series:sportklasse_cup" },
  { re: /\bkamptal\s*trophy\b.{0,24}\b(kids|youngsters)\b/i, token: "series:kamptal_kids" },
  { re: /\bnachwuchscup\b/i, token: "series:at_nachwuchscup" },
  { re: /\bmtb\s*bundesliga\b|\bgerman\s*cycling\s*(?:mtb\s*)?bundesliga\b/i, token: "series:mtb_bundesliga" },
  { re: /\bnachwuchs(?:s)?bundesliga\b|\bnachwuchssichtung\b|\bnachwuchs-?bl\b/i, token: "series:mtb_nachwuchs_bl" },
  { re: /\bpko\s*(ubezpieczenia\s*)?junior\s*race\b|\bjunior\s*race\b/i, token: "series:pko_junior_race" },
  { re: /\bmnd\s*cup\b/i, token: "series:mnd_cup" },
  { re: /\bškoda\s*cup\b|\bskoda\s*cup\b/i, token: "series:skoda_cup" },
  { re: /\brad[-\s]?bundesliga\b/i, token: "series:rad_bundesliga" },
  { re: /\bsp\s*cc\b|\bslovensky\s*pohar\s*(cc|cestn)/i, token: "series:sp_cc" },
  { re: /\bokolo\s*slovenska\b/i, token: "series:okolo_slovenska" },
  { re: /\bpuchar\s*polski\s*mtb|\bpp\s*mtb\s*xco\b/i, token: "series:puchar_polski_xco" },
  { re: /\bz[aá]vod\s*m[ií]ru\b|\bpeace\s*race\b/i, token: "series:zavod_miru" },
  { re: /\broad\s*cycling\s*league\b/i, token: "series:at_road_league" },
  { re: /\baustrian\s*junior\s*series\b|\barbo\s*asko\b/i, token: "series:at_junior_series" },
  { re: /\bkujebike\b/i, token: "series:kujebike" },
  {
    re: /\bdecathlon\s*cyklomaraton\b.{0,24}\b(d[eě]tsk|kids)\b/i,
    token: "series:decathlon_cyklo_kids",
  },
  {
    re: /^(?!.*\bd[eě]tsk).*\bdecathlon\s*cyklomaraton\b/i,
    token: "series:decathlon_cyklo",
  },
  {
    re: /\bmtb\s*trilogy\b.*\benduro\b/i,
    token: "series:mtb_trilogy_enduro",
  },
  {
    re: /^(?!.*\benduro\b).*\bmtb\s*trilogy\b/i,
    token: "series:mtb_trilogy",
  },
  {
    re: /\bdetske\s*preteky\b.{0,48}bratislavsk|\bbratislavsk[yý]\s*mtb\s*maraton\b.{0,40}\b(detske|kids)\b/i,
    token: "series:bratislava_mtb_kids",
  },
  {
    re: /^(?!.*\bdetske\b).*\bbratislavsk[yý]\s*mtb\s*maraton\b/i,
    token: "series:bratislava_mtb",
  },
  { re: /\bbmx\s*racing\s*league\b/i, token: "series:at_bmx_league" },
  { re: /\bcyclo-?cross\s*bundesliga|\bcx\s*bundesliga\b/i, token: "series:cx_bundesliga" },
  { re: /\bspdh\b/i, token: "series:spdh" },
  { re: /\bspen\b/i, token: "series:spen" },
  { re: /\bnolimited\s*cup\b|\bslovensky\s*pohar\s*(cx|cyklokros)/i, token: "series:sk_cx" },
  { re: /\bcesky\s*pohar\s*bmx|\bcp\s*bmx\b/i, token: "series:cesky_pohar_bmx" },
  { re: /\bslovensky\s*pohar\s*bmx\s*racing/i, token: "series:sk_bmx_racing" },
  { re: /\bslovensky\s*pohar\s*bmx\s*freestyle|\bsp\s*bmx\s*freestyle/i, token: "series:sk_bmx_fs" },
  { re: /\bslovensky\s*pohar\s*trial/i, token: "series:sk_trial" },
  { re: /\bslovensky\s*pohar\s*(na\s*)?drahe|\bslovensky\s*pohar\s*draha/i, token: "series:sk_track" },
  { re: /\blawi\s*tour\b/i, token: "series:lawi_tour" },
  { re: /\broad\s*stage\b/i, token: "series:road_stage" },
  { re: /\bgravel\s*blinduro\b|\bblinduro\b/i, token: "series:blinduro" },
  { re: /\bwest\s*bohemia\s*tour\b/i, token: "series:west_bohemia" },
  { re: /\bauner\s*gravity\b|\baustria(?:n)?\s*(?:auner\s*)?gravity\s*series\b|\baags\b|\baustria(?:n)?\s*downhill\s*cup\b/i, token: "series:at_gravity" },
  { re: /\b(vpace\s*)?kids\s*cup\b/i, token: "series:kids_cup" },
  { re: /\bcube\s*(kids\s*)?cup\b/i, token: "series:cube_cup" },
  { re: /\btbc\b|\btbc\s*s[eé]rie\b/i, token: "series:tbc_cx" },
  { re: /\brookies\s*(dh\s*)?cup\b|\brdc\b/i, token: "series:rookies_dh" },
  { re: /\bixs\s*(european\s*)?(downhill|dh)\s*cup\b|\bixs\s*edc\b|\bixs\s*dhc\b/i, token: "series:ixs_dh" },
  { re: /\bczech\s*enduro|\benduro\s*serie/i, token: "series:czech_enduro" },
  { re: /\bprazsky\s*mtb\s*pohar|pražský\s*mtb\s*pohár/i, token: "series:prazsky_mtb" },
  { re: /\bcesky\s*pohar\s*mtb|český\s*pohár\s*mtb|poharmtb/i, token: "series:cesky_pohar_mtb" },
  { re: /\buci\s*mtb\s*world\s*(cup|series)\b/i, token: "series:uci_mtb_ws" },
  { re: /\bd[eě]tsk[yý]\s*mtb\s*cup\b/i, token: "series:detsky_mtb_cup" },
  {
    re: /\bvelk[yý]\s*h[aá]j\b|\bpohar\s*m[cč]\s*praha\s*4\b/i,
    token: "series:pohar_praha_4",
  },
  {
    re: /\bppkbike\b|\bpohar\s*plzenskeho\s*kraje\b/i,
    token: "series:ppkbike",
  },
  { re: /\bpohar\s*kv\s*kraje\b/i, token: "series:pohar_kv_hk" },
  { re: /\bdetska\s*tour(\s*petra\s*sagana)?\b|\bdtps\b/i, token: "series:dtps" },
  { re: /\balb-?gold\s*juniors/i, token: "series:alb_gold" },
  { re: /\brookies\s*cup\s*ostbayern\b/i, token: "series:rookies_ostbayern" },
  { re: /\bxco-?bikecup\b/i, token: "series:xco_bikecup" },
  { re: /\bjunior\s*bike\s*cup\b/i, token: "series:junior_bike_cup" },
  { re: /\bon-off\s*mtb/i, token: "series:on_off_mtb" },
  { re: /\bpoland\s*bike\b/i, token: "series:poland_bike" },
  { re: /\bsalzkammergut\s*trophy\b/i, token: "series:skg_trophy" },
  { re: /\bpeklo\s*severu\b/i, token: "series:peklo_severu" },
  { re: /\bsport\s*challenge\b/i, token: "series:sport_challenge" },
  { re: /\bsumavsk[yý]\s*(mtb\s*)?pohar\b|\bšumavsk[yý]\s*(mtb\s*)?pohár\b/i, token: "series:sumavsky" },
  { re: /\bbayerwald\s*mtb\s*cup\b/i, token: "series:bayerwald" },
  { re: /\bwerdenfels/i, token: "series:werdenfels" },
  { re: /\bpodkrkonossk[yý]\s*maraton\b|\bpodkrkonošsk[yý]\s*maraton\b/i, token: "series:podkrkonossky" },
  { re: /\brhein-main\s*cup\b/i, token: "series:rhein_main" },
  { re: /\beldorado\s*kids/i, token: "series:eldorado_kids" },
  { re: /\bktm\s*junior\s*challenge\b/i, token: "series:ktm_junior" },
  { re: /\bdetska\s*vrl\b|\bvrl\s*adriana\s*babica/i, token: "series:detska_vrl" },
  { re: /\bberg\s*&\s*bike\b|\bmpdv\s*(mountainbike\s*)?cup\b/i, token: "series:berg_bike" },
  { re: /\bwiesbadener\s*stadtmeisterschaft\b/i, token: "series:wiesbaden_stadt" },
  { re: /\ballga[eu]er\s*alpenwasser\b/i, token: "series:allgaeu_kids" },
  { re: /\bzanzenberg\b/i, token: "series:zanzenberg" },
  { re: /\bglobmetal\b/i, token: "series:globmetal" },
  { re: /\b(skoda\s*)?swiss\s*bike\s*cup\b/i, token: "series:skoda_swiss_bike" },
  { re: /\bvittoria(-fischer)?\b/i, token: "series:vittoria_fischer" },
  { re: /\bkids\s*bike\s*cup\s*valais\b|\bvalais\/wallis\b/i, token: "series:valais_kids" },
  { re: /\bvaliant\s*gp\b/i, token: "series:valiant_gp" },
  { re: /\bbike\s*kingdom\b/i, token: "series:bike_kingdom" },
  { re: /\bbundicycling\b/i, token: "series:bundi_kids" },
  { re: /\beiger\s*bike.*kids\b|\bkids\s*race.*eiger\b/i, token: "series:eiger_kids" },
  { re: /\beiger\s*bike\s*challenge\b/i, token: "series:eiger_adult" },
  { re: /\bkids\s*bike\s*trophy\b/i, token: "series:kids_bike_trophy" },
  { re: /\bxco-nrw\b|\bschuler[\s-]*cup\b|\bschüler[\s-]*cup\b/i, token: "series:xco_nrw" },
  { re: /\brena\s*kids\b/i, token: "series:rena_kids" },
  { re: /\bsparkassen[\s-]*kids\b/i, token: "series:albstadt_kids" },
  { re: /\bstoakart\b/i, token: "series:stoakart" },
  { re: /\bjarni\s*bahno\b|\bbahno\b/i, token: "series:bahno" },
  { re: /\bbike\s*revolution\b/i, token: "series:bike_revolution" },
  { re: /\bbikeside\b/i, token: "series:bikeside" },
  { re: /\bcopa\s*madrid\b/i, token: "series:copa_madrid" },
  { re: /\blillelunds\b/i, token: "series:lillelunds" },
  { re: /\bmtb\s*race\s*series\b/i, token: "series:mtb_race_series" },
  { re: /\bmarathon[\s-]*man\b/i, token: "series:marathon_man" },
  { re: /\bkr[aá]l\s+[sš]umavy\b/i, token: "series:kral_sumavy" },
  { re: /\bmalevil\b/i, token: "series:malevil" },
  { re: /\bhoral\b/i, token: "series:horal" },
  { re: /\bnationalpark\s*bike\b/i, token: "series:np_bike" },
  { re: /\bgrand\s*raid\b/i, token: "series:grand_raid" },
  { re: /\bevol[eé]nard\s*fmv\b/i, token: "series:evolenard_fmv" },
  { re: /\bpomerania\b/i, token: "series:pomerania" },
  { re: /\bsilesia\s*bike\b/i, token: "series:silesia_bike" },
  { re: /\bhero\s*(s[uü]dtirol|dolomites)\b/i, token: "series:hero_dolomites" },
  { re: /\btroi\s*trek\b/i, token: "series:troi_trek" },
  { re: /\bsloenduro\b/i, token: "series:sloenduro" },
  { re: /\b3\s*nations\s*cup\b/i, token: "series:3_nations" },
  { re: /\bitalia\s*bike\s*cup\s*young\b/i, token: "series:ibc_young" },
  { re: /\bitalia\s*bike\s*cup(?!\s*young)\b/i, token: "series:ibc" },
  { re: /\bcoppa\s*italia\s*giovanile\b/i, token: "series:cig_mtb" },
  { re: /\bcopa\s*catalana\s*internacional\b/i, token: "series:copa_cat_int" },
  { re: /\bcopa\s*catalunya\s*btt\b/i, token: "series:copa_cat_btt" },
  { re: /\bcopa\s*de\s*espa[nñ]a\s*xcm\b/i, token: "series:copa_es_xcm" },
  { re: /\bcopa\s*de\s*espa[nñ]a\s*enduro\b/i, token: "series:copa_es_enduro" },
  { re: /\bcopa\s*de\s*espa[nñ]a\s*(dh|descenso)\b/i, token: "series:copa_es_dh" },
  { re: /\bcroatia\s*mtb\s*xco\s*cup\b|\bmtb\s*croatia\s*cup\b/i, token: "series:croatia_xco" },
  { re: /\bkultainen\s*kampi\b/i, token: "series:kampi" },
  { re: /\b4\s*islands\s*epic\b/i, token: "series:4_islands" },
  { re: /\bmtb\s*kids\s*series\b|\bvlaanderen\s*mtb\s*kids\b/i, token: "series:vl_kids" },
  { re: /\bmtb\s*xco\s*series\b|\bvlaanderen\s*mtb\s*xco\b/i, token: "series:vl_xco" },
  { re: /\boost-nederland\b|\bmtb\s*cup\s*oost\b/i, token: "series:oost_nl" },
  { re: /\bstreetrace\b/i, token: "series:streetrace" },
  { re: /\bnk\s*mountainbike\b/i, token: "series:nk_mtb" },
  { re: /\bsloxcup\b|\bslo\s*x[\s-]*cup\b/i, token: "series:sloxcup" },
  {
    re: /\bslovenia\s*downhill\b|\bslovenija\s*downhill\b/i,
    token: "series:slovenia_dh",
  },
  { re: /\bmb\s*race\b/i, token: "series:mb_race" },
  { re: /\btransmaurienne\b/i, token: "series:transmaurienne" },
  { re: /\broc\s*d['’]?azur\b/i, token: "series:roc_azur" },
  { re: /\brye\s*bike\b/i, token: "series:rye_bike" },
  { re: /\bcrosskov[aá]csi\b/i, token: "series:crosskovacsi" },
  { re: /\balpentour\b/i, token: "series:alpentour" },
  { re: /\b(la\s*)?rioja\s*bike\b/i, token: "series:rioja_bike" },
  { re: /\b(telenet\s*)?superprestige\b/i, token: "series:superprestige" },
  { re: /\buci\s*cyclo-?cross\s*world\s*cup\b|\bcyclo-?cross\s*world\s*cup\b/i, token: "series:uci_cx_wc" },
  { re: /\buec\b/i, token: "series:uec" },
  { re: /\bworld\s*cup\b|\bswc\b|\bcdm\b/i, token: "series:world_cup" },
];

const NOISE_WORDS =
  /\b(zavod|race|open|memorial|memoria|uci|c1|c2|c3|hc|xco|xcc|xcm|dh|enduro|gravel|road|mtb|cx|bmx|elite|junior|u23|masters|kids|deti|mladez|vpace)\b/gi;

/** Sponsor / marketing fluff that differs between official and calendar titles. */
const SPONSOR_NOISE =
  /\b(skoda\s*auto|škoda\s*auto|direct|ozp|galaxy|ceska\s*sporitelna|ceska\s*sporitelna|generali|uniqa|kooperativa|slavia|tipsport)\b/gi;

/** Calendar roots that must not count as “same URL”. */
const GENERIC_HOST_PATH =
  /^(hynekmusil\.cz|sumator\.cz|mtbs\.cz|radsport-events\.de|eventivsport\.com|velokal\.de|jiskra\.potocky\.cz|jihoceskymtbpohar\.cz|maraton\.cz|mso\.swiss)(\/(kalendar|sekce\/kalendar|map|race\/?|terminovka)?)?$/i;

/** Series calendars / hub pages — shared by every round, never identity. */
const CALENDAR_URL_PATH =
  /kidscup\.bike\/(en\/)?(race-calendar|rennkalender)|rookiescup\.bike\/(en\/)?(race-calendar|rennkalender)|ixsdownhillcup\.com\/(en\/)?(race-calendar|rennkalender)|cup\.cube\.eu\/?(anmeldung)?\/?$|kolopro\.cz\/zavody\/?$|juniorcup\.net\/?$|iprimacup\.cz\/zavody-20\d{2}|poharmtb\.cz\/(cross-country|enduro|downhill)|zapadoceskaamaterskaliga\.cz\/kalendare|prahamtb\.cz|enduroserie\.cz\/zavody|enduro\.sportsoft\.cz|cyklokros\.cz\/kalendar|ucimtbworldseries\.com\/calendar|swiss-cycling\.ch\/.*kalender|cyclingaustria\.at\/kalender|detskymtbcup\.cz\/?$|skvelopraha\.cz\/velky-haj|ppkbike\.cz|ppk-hk\.cz|cyklistikaszc\.sk\/.*kalendar|albgold-juniorscup\.de|rookiescup-ostbayern\.de\/rennen|xco-bikecup\.de|schwarzwaelder-mtb-cup\.de|rhein-eifel-mtb-cup\.de|mtb-oberschwaben-cup\.de|mtbsaarlandliga\.de\/rennen|juniorbikecup\.at\/termine|polandbike\.pl\/kalendarz|salzkammergut-trophy\.at|pekloseveru\.cz\/(cz\/)?registrace|pekloseveru\.cz\/en\/registration|pekloseveru\.cz\/.*propozice-serialu|pekloseveru\.cz\/.*series-regulations|ustimtbcup\.cz\/?$|jcp-mtb\.cz\/?$|bayerwald-mtb-cup\.com\/?$|skiclub-bb\.com\/werdenfelscup|mtb-rhein-main-cup\.de\/?$|mtb-kidscup\.de\/start\/termine-2|mountainbike-challenge\.at\/?$|soof\.sk\/podujatia-a-akcie|mpdv-cup\.de\/?$|swissbikecup\.ch(\/(en|de|fr))?\/?$|mtb-cup\.ch\/(en\/)?race\/?$|valais-cycling\.ch\/.*kids-bike-cup-valais|bikekingdom\.ch\/.*kids-cup|eigerbike\.ch\/.*kids-race|eigerbike\.ch\/.*race\/informations|marathon-man\.eu\/?$|mtbpomerania\.pl\/?$|silesia\.bike\/?$|sloenduro\.com\/.*sloenduro-calendar|sloxcup\.com\/dirke-2026|sloveniadownhillcup\.si\/(en\/)?(races|dirke)-2026|belgiancycling\.be\/.*3-nations-cup\/kalender|cycling\.vlaanderen\/competitie\/mtb\/(xco|kids)-series|mtbcompetitieoostnederland\.nl\/.*agenda-mbt-cup|knwu\.nl\/kampioenschappen\/nk-mountainbike|knwu\.nl\/nieuws\/klaar-voor-mtb-streetrace|federciclismo\.it\/.*circuiti-mtb\/(italia-bike-cup|coppa-italia-giovanile)|ciclisme\.cat\/campionat\/btt\/copa-catal|hbs\.hr\/kalendar|pyoraily\.fi\/.*kultainen-kampi|esmtb\.com\/calendario-de-las-copas-de-espana|bikeclub-engelberg\.ch\/wp\/valiant-gp|brvinfo\.ch\/bundicycling-kidscup|xco-nrw-cup\.de\/?$|schwarzwald-bike-marathon\.de\/.*rena-kids-cup|albstadt-bike-marathon\.de\/?$|rsv-bad-griesbach\.de\/?$|bahno\.ambike\.com\/?$|mtbraceseries\.ch\/egg|bikeside\.ch(\/kategorien)?\/?$|fmciclismo\.com\/.*ESCUELAS|superprestigecyclocross\.be\/.+\/kalender\/?$|ucicyclocrossworldcup\.com\/.+\/calendar\/?$|uec\.ch\/.+\/calendar|detskatour\.sk\/?$|lines-mag\.at\/austrian-gravity-series\/?$|raceresult\.com\/events\/?$|mtb-bundesliga\.net\/(rennen\/)?$|mtb-bundesliga\.net\/nachwuchs-bl|polandbike\.pl\/junior-race|kalendar\.sportsoft\.cz\/?$|pucharmtb\.pl\/kalendarz|czechcyclingfederation\.com\/(en\/)?events\/(mnd-cup|skoda-cup)|cyclingaustria\.at\/news\/.*cycling-austria-cups|sport-base\.eu\/competitions\/?$/i;

/** Leading locale segment: /en/race, /de/rennen, /cs/zavod — same page, other language. */
const LOCALE_SEGMENT =
  /^\/(en|de|cs|cz|sk|pl|fr|it|es|nl|hu|hr|sl|si|ru|uk|at|ch|dk|fi|no|se|pt|ro|bg|gr|el|tr|eng|deu|ger)(?:-[a-z]{2})?(?=\/|$)/i;

/** Directory-index leaves that carry no identity. */
const INDEX_LEAF = /\/(index|default|home)\.(html?|php|aspx?)$/i;

/** Same page reached in another language / via a directory index → one identity. */
function canonicalPath(path: string): string {
  let p = path.replace(INDEX_LEAF, "");
  // Locales can be nested (/en/de/ never happens, but /en//race does) — loop once.
  const stripped = p.replace(LOCALE_SEGMENT, "");
  if (stripped !== p) p = stripped;
  return p.replace(/\/+/g, "/").replace(/\/+$/, "");
}

/**
 * Strip tracking noise; hostname + pathname only.
 * Returns empty string for unusable / generic calendar URLs.
 */
export function normalizeUrlForDedup(raw: string | null | undefined): string {
  if (!raw?.trim()) return "";
  try {
    const u = new URL(raw.trim());
    const host = u.hostname.replace(/^www\./i, "").toLowerCase();
    const path = u.pathname.replace(/\/+$/, "") || "";
    // Drop empty or root-only aggregators
    const key = `${host}${path}`.toLowerCase();
    if (GENERIC_HOST_PATH.test(key) || GENERIC_HOST_PATH.test(host)) return "";
    if (CALENDAR_URL_PATH.test(key)) return "";
    // Bare domain with no meaningful path → ignore
    if (!path || path === "/") return "";
    // Language-neutral identity, but only after the calendar filters have seen
    // the original path — the hub patterns are written with locale prefixes.
    // RaceHub tabs describe one event UUID; keep different UUIDs separate.
    const raceHubEvent = host === "race-hub.io" && path.match(/^\/events\/([a-f0-9-]{36})(?:\/(?:info|participants|results))?$/i);
    const slimPath = raceHubEvent ? `/events/${raceHubEvent[1]}` : canonicalPath(path);
    const slimKey = `${host}${slimPath}`.toLowerCase();
    if (slimKey !== key) {
      if (GENERIC_HOST_PATH.test(slimKey) || CALENDAR_URL_PATH.test(slimKey)) return "";
      if (!slimPath || slimPath === "/") return "";
    }
    const sportsoftEvent = host.endsWith("sportsoft.cz") ? u.searchParams.get("e") : null;
    if (host.endsWith("sportsoft.cz") && /startreg\.aspx$/i.test(path) && !sportsoftEvent) {
      return "";
    }
    const radBlEvent = host.endsWith("rad-bundesliga.net")
      ? u.searchParams.get("event_id")
      : null;
    if (host.endsWith("rad-bundesliga.net")) {
      return radBlEvent ? `${host}?event_id=${radBlEvent}` : "";
    }
    return sportsoftEvent ? `${slimKey}?e=${sportsoftEvent}` : slimKey;
  } catch {
    return "";
  }
}

export function urlsOverlap(
  a: (string | null | undefined)[] | undefined,
  b: (string | null | undefined)[] | undefined,
): boolean {
  const A = new Set((a ?? []).map(normalizeUrlForDedup).filter(Boolean));
  if (!A.size) return false;
  for (const u of b ?? []) {
    const n = normalizeUrlForDedup(u);
    if (n && A.has(n)) return true;
  }
  return false;
}

/**
 * Identity string for dedup: aliases expanded, round numbers / class-only noise stripped,
 * but series + place tokens kept (unlike normalizeName which drops cp/cup/mtb).
 */
export function canonicalizeForDedup(name: string): string {
  let s = fold(raceIdentityName(name));
  const aliasHits: string[] = [];
  for (const rule of SERIES_ALIAS_RULES) {
    if (rule.re.test(s)) {
      aliasHits.push(rule.token);
      s = s.replace(rule.re, " ");
    }
  }
  s = s
    .replace(/\b\d{1,2}\.\s*/g, " ")
    .replace(/\b20\d{2}\b/g, " ")
    .replace(/\b\d{1,2}\s*[-–/]\s*\d{1,2}\s*\/\s*\d{1,2}\b/g, " ")
    .replace(SPONSOR_NOISE, " ")
    .replace(NOISE_WORDS, " ")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return [...aliasHits, s].filter(Boolean).join(" ").trim();
}

export function seriesAliasTokens(name: string): string[] {
  const s = fold(name);
  return SERIES_ALIAS_RULES.filter((r) => r.re.test(s)).map((r) => r.token);
}

/**
 * Multilingual national-championship identity.
 *
 * Federations publish "Mistrzostwa Polski …" while aggregators ship the English
 * "Polish National Championships - XCM". Bigram similarity between those is
 * ~0.2, so same-day + same-place never clears the merge threshold on its own.
 * A shared country token restores the match — but only when both titles are
 * championships of the *same* country (PL vs CZ stays apart).
 */
const NATIONAL_CHAMPIONSHIP_TOKENS: { re: RegExp; token: string }[] = [
  {
    re: /\bmistrzostwa\s+polski\b|\bpolish\s+national\s+champ|\bnational\s+championships?\s+of\s+poland\b/i,
    token: "nat:pl",
  },
  {
    re: /\bmistrovstv[ií]\s+(?:republiky|cr|ceske|ceska|ceska\s+republiky)|\bm[cč]r\b|\bczech\s+national\s+champ|\bnational\s+championships?\s+of\s+(?:the\s+)?czech/i,
    token: "nat:cz",
  },
  {
    re: /\bmajstrovstv[aá]\s+slovenska|\bmsr\b|\bslovak\s+national\s+champ|\bnational\s+championships?\s+of\s+slovakia/i,
    token: "nat:sk",
  },
  {
    re: /\bdeutsche\s+meisterschaft|\bgerman\s+national\s+champ|\bnational\s+championships?\s+of\s+germany|\bdm\s+(?:mtb|xco|xcm|rennrad|radcross)/i,
    token: "nat:de",
  },
  {
    re: /\b(?:oesterreichische|osterreichische|österreichische)\s+meisterschaft|\baustrian\s+national\s+champ|\bnational\s+championships?\s+of\s+austria|\bom\s+(?:mtb|xco|xcm)/i,
    token: "nat:at",
  },
  {
    re: /\bcampionat[oi]\s+italian|\bitalian\s+national\s+champ|\bnational\s+championships?\s+of\s+italy/i,
    token: "nat:it",
  },
  {
    re: /\bcampeonato\s+de\s+espana|\bspanish\s+national\s+champ|\bnational\s+championships?\s+of\s+spain/i,
    token: "nat:es",
  },
  {
    re: /\bchampionnats?\s+de\s+france|\bfrench\s+national\s+champ|\bnational\s+championships?\s+of\s+france/i,
    token: "nat:fr",
  },
];

export function nationalChampionshipTokens(name: string): string[] {
  const s = fold(name);
  return NATIONAL_CHAMPIONSHIP_TOKENS.filter((r) => r.re.test(s)).map((r) => r.token);
}

/** Titles that are basically just a UCI class / empty after cleaning. */
export function isWeakRaceName(name: string): boolean {
  const folded = fold(name)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!folded || folded.length < 4) return true;
  if (/^(uci\s*)?(hc|c[1-3]|cdm)$/i.test(folded)) return true;
  if (/^(uci\s*c[1-3]|uci\s*hc)$/i.test(folded)) return true;
  if (/^(uci mtb world cup|nmnm|vimperk|bedrichov)$/.test(folded)) return true;
  const canon = canonicalizeForDedup(name);
  return !canon || canon.length < 3;
}

/**
 * Whether a name is written as one word or two is a spelling, not a race.
 *
 * "Park Bike" and "PARKBIKE" are the same race at Ostrov, listed by two
 * calendars; on bigrams the space between the halves costs enough similarity
 * to drop the pair below every threshold that would have caught it. The same
 * goes for Bikemaraton/Bike maraton and Cyklokros/Cyklo kros, which is most of
 * the Czech calendar.
 */
function despace(s: string): string {
  return s.replace(/\s+/g, "");
}

/** Dice coefficient on character bigrams, blind to where the spaces fall. */
export function nameSimilarity(a: string, b: string): number {
  const x = canonicalizeForDedup(a) || normalizeName(a);
  const y = canonicalizeForDedup(b) || normalizeName(b);
  return Math.max(dice(x, y), dice(despace(x), despace(y)));
}

function dice(x: string, y: string): number {
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bigrams = (s: string) => {
    const out: string[] = [];
    for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
    return out;
  };
  const A = bigrams(x);
  const B = bigrams(y);
  if (!A.length || !B.length) return 0;
  let inter = 0;
  const pool = [...B];
  for (const g of A) {
    const i = pool.indexOf(g);
    if (i >= 0) {
      inter += 1;
      pool.splice(i, 1);
    }
  }
  return (2 * inter) / (A.length + B.length);
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function placeTokens(...places: (string | null | undefined)[]): string[] {
  const out = new Set<string>();
  for (const p of places) {
    if (!p) continue;
    for (const w of fold(p)
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((t) => t.length >= 4)) {
      out.add(w);
    }
  }
  return [...out];
}

const VENUE_FORMAT_WORDS =
  /\b(cyklokros|cyclocross|\bcx\b|gravel|maraton|marathon|xco|xcm|xcc|enduro|downhill|\bdh\b|silnic|road|mtb|casovka|casovka)\b/i;

function titlePlaceWords(name: string): string[] {
  return canonicalizeForDedup(name)
    .split(/\s+/)
    .filter((w) => !w.startsWith("series:"));
}

function isPlaceOnlyTitle(name: string, placeText?: string | null): boolean {
  const words = titlePlaceWords(name);
  if (!words.length) return isWeakRaceName(name);
  const ptoks = placeTokens(placeText, name);
  return words.every((w) => ptoks.some((t) => t.includes(w) || w.includes(t)));
}

function hasVenueFormatHint(ev: DedupEvent): boolean {
  const blob = `${ev.name} ${ev.seriesName ?? ""}`;
  if (VENUE_FORMAT_WORDS.test(fold(blob))) return true;
  return seriesAliasTokens(blob).some((t) => t.includes("cx") || t.includes("cyclo"));
}

function sharedPlaceTitleToken(a: DedupEvent, b: DedupEvent): string | null {
  const venueTokens = placeTokens(a.placeText, b.placeText);
  if (!venueTokens.length) return null;
  const wordsA = titlePlaceWords(a.name);
  const wordsB = titlePlaceWords(b.name);
  for (const t of venueTokens) {
    const inA = wordsA.some((w) => w.includes(t) || t.includes(w));
    const inB = wordsB.some((w) => w.includes(t) || t.includes(w));
    if (inA && inB) return t;
  }
  return null;
}

/** Canonical title with venue words stripped so "Blovice - DÚŠA KAP" ≈ "5. TalentCUP: DÚŠA KAP". */
/**
 * What is left of a name once the venue is taken out of it — with the series
 * folded in, or without.
 *
 * With it, a row that names its cup matches one whose title carries the cup in
 * words. Without it is the case that was missing: "Park Bike" from the
 * federation and "Ostrov — PARKBIKE OSTROV" from the cup are one race, but the
 * cup's row canonicalises to "series:pohar_kv_hk parkbike hk", and against
 * two short words that is mostly series. Both forms are compared and the
 * better one counts.
 */
export function coreCanonical(
  ev: DedupEvent,
  other: DedupEvent,
  opts?: { withSeries?: boolean },
): string {
  let s = fold(ev.name);
  for (const tok of placeTokens(ev.placeText, other.placeText)) {
    s = s.replace(new RegExp(`\\b${escapeRe(tok)}\\b`, "g"), " ");
  }
  const withSeries = opts?.withSeries ?? true;
  const blob = withSeries && ev.seriesName ? `${s} ${fold(ev.seriesName)}` : s;
  return canonicalizeForDedup(blob);
}

function parseDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
}

export function daysBetween(a: string, b: string): number {
  return Math.abs(parseDay(a) - parseDay(b));
}

type DateSpan = { startDate: string; endDate?: string | null };

/** Intervals touch or gap ≤ maxGap days (covers Sat+Sun multi-day cups). */
export function datesCompatible(a: DateSpan, b: DateSpan, maxGap = 1): boolean {
  const a0 = parseDay(a.startDate);
  const a1 = parseDay(a.endDate || a.startDate);
  const b0 = parseDay(b.startDate);
  const b1 = parseDay(b.endDate || b.startDate);
  const lo = Math.min(a0, a1);
  const hi = Math.max(a0, a1);
  const lo2 = Math.min(b0, b1);
  const hi2 = Math.max(b0, b1);
  if (hi < lo2) return lo2 - hi <= maxGap;
  if (hi2 < lo) return lo - hi2 <= maxGap;
  return true;
}

/** "Gliwice, Gliwice" is "Gliwice": a calendar that gives the town as both the venue and the town. */
export function dedupeCommaParts(place: string): string {
  const seen = new Set<string>();
  return place
    .split(",")
    .map((p) => p.trim())
    .filter((p) => {
      const k = fold(p);
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .join(", ");
}

export function isGarbagePlace(place?: string | null): boolean {
  const p = fold(place || "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return (
    !p ||
    /^(uci\s*(c[123]|cn|hc)|unknown|silnice)$/.test(p) ||
    /^(czechia|czech republic|cesko|ceska republika|poland|polsko|slovakia|slovensko|austria|rakousko|autriche|osterreich|germany|nemecko|allemagne|deutschland|italy|italie|italia|italien|hungary|madarsko|switzerland|suisse|schweiz|svycarsko|france|frankreich|francie|spain|espagne|spanien|belgium|belgique|belgien|netherlands|pays bas|niederlande|united kingdom|royaume uni|great britain|slovenia|slovenie|portugal|croatia|croatie|greece|grece)$/.test(
      p,
    ) ||
    // A province is not a venue. The Austrian federation's calendar gives the
    // federal state and nothing finer, which geocodes to the state capital —
    // so a race listed there and the same race listed by its organiser sat 80km
    // apart and never met. Coarse enough to place a pin, too coarse to say two
    // races are not the same one.
    /^(wien|niederosterreich|oberosterreich|steiermark|karnten|salzburg|tirol|vorarlberg|burgenland)$/.test(
      p,
    )
  );
}

export function placesNearby(
  a: { lat?: number | null; lng?: number | null; placeText?: string | null },
  b: { lat?: number | null; lng?: number | null; placeText?: string | null },
  maxKm = 25,
): boolean {
  if (a.lat != null && a.lng != null && b.lat != null && b.lng != null) {
    return distanceKm({ lat: a.lat, lng: a.lng }, { lat: b.lat, lng: b.lng }) <= maxKm;
  }
  const pa = fold(a.placeText || "").replace(/[^a-z0-9\s]/g, " ").trim();
  const pb = fold(b.placeText || "").replace(/[^a-z0-9\s]/g, " ").trim();
  if (!pa || !pb || isGarbagePlace(pa) || isGarbagePlace(pb)) return false;
  const ta = pa.split(/\s+/).filter((w) => w.length >= 4);
  const tb = pb.split(/\s+/).filter((w) => w.length >= 4);
  return ta.some((w) => pb.includes(w)) || tb.some((w) => pa.includes(w));
}

/**
 * Two-letter country of the venue, when the caller knows it. A country is the
 * one part of a place that survives a garbage place name: "United Kingdom" is
 * useless as a venue and conclusive as a country.
 */
function countriesConflict(
  a: { countryCode?: string | null },
  b: { countryCode?: string | null },
): boolean {
  const x = (a.countryCode ?? "").trim().toUpperCase();
  const y = (b.countryCode ?? "").trim().toUpperCase();
  return x.length === 2 && y.length === 2 && x !== y;
}

export type DedupEvent = {
  startDate: string;
  countryCode?: string | null;
  endDate?: string | null;
  name: string;
  lat?: number | null;
  lng?: number | null;
  placeText?: string | null;
  seriesName?: string | null;
  fingerprint?: string;
  /** website / registration / race-detail source URLs (not calendar roots) */
  urls?: (string | null | undefined)[];
  /** Canonical discipline ids, used to tell two races at one venue apart. */
  disciplines?: string[] | null;
};

export type DedupScore = {
  score: number;
  reasons: string[];
};

/**
 * Multi-signal score. Signals: fingerprint, URL, date, place, name/alias.
 * Merge when score ≥ {@link DEDUP_THRESHOLD}.
 */
export const DEDUP_THRESHOLD = 50;

export function hasIdentityConflict(reasons: string[]): boolean {
  return reasons.some(reason => ["edition_conflict", "country_conflict", "round_conflict", "format_conflict", "discipline_conflict", "gender_conflict", "same_url_other_race"].includes(reason));
}

export function scoreDuplicate(a: DedupEvent, b: DedupEvent): DedupScore {
  a = { ...a, name: raceIdentityName(a.name) };
  b = { ...b, name: raceIdentityName(b.name) };
  const viewingTrip = /\b(viewing\s+weekend|spectator\s+(?:trip|package)|race\s+viewing)\b/i;
  if (viewingTrip.test(a.name) !== viewingTrip.test(b.name)) return { score: 0, reasons: ["format_conflict"] };
  const reasons: string[] = [];
  let score = 0;

  const sameUrl = urlsOverlap(a.urls, b.urls);
  const datesOk = datesCompatible(a, b, 1);
  // URLs and fingerprints are lookup keys, not permission to ignore identity.
  // A club can reuse one detail URL every season; nogps fingerprints can also
  // collide across countries and formats because they omit those dimensions.
  if (a.startDate.slice(0, 4) !== b.startDate.slice(0, 4) && !datesOk) {
    return { score: 0, reasons: ["edition_conflict"] };
  }
  if (countriesConflict(a, b)) return { score: 0, reasons: ["country_conflict"] };
  const sameDay = a.startDate.slice(0, 10) === b.startDate.slice(0, 10);
  let near = placesNearby(a, b);
  const ca = coreCanonical(a, b);
  const cb = coreCanonical(b, a);
  const ba = coreCanonical(a, b, { withSeries: false });
  const bb = coreCanonical(b, a, { withSeries: false });
  const sim = Math.max(
    nameSimilarity(a.name, b.name),
    dice(ca, cb),
    dice(despace(ca), despace(cb)),
    dice(ba, bb),
    dice(despace(ba), despace(bb)),
  );
  const aliasesA = seriesAliasTokens(`${a.name} ${a.seriesName ?? ""}`);
  const aliasesB = seriesAliasTokens(`${b.name} ${b.seriesName ?? ""}`);
  const sharedAlias = aliasesA.some((t) => aliasesB.includes(t));
  const weakA = isWeakRaceName(a.name);
  const weakB = isWeakRaceName(b.name);

  // Distinct formats at the same venue/weekend (XCO vs biatlon, DH vs XCM, …)
  if (formatConflict(a.name, b.name)) {
    return { score: 0, reasons: ["format_conflict"] };
  }
  // A road ride next to a gravel ride has its own listing and entry route.
  // Shared venue/date/URL cannot turn disjoint known sports into one event.
  if (a.disciplines?.length && b.disciplines?.length && !sharesDisciplineFamily(a.disciplines, b.disciplines)) {
    return { score: 0, reasons: ["discipline_conflict"] };
  }

  // Round 9 and round 10 of one cup are two races, however alike they read.
  const roundA = roundNumber(a.name);
  const roundB = roundNumber(b.name);
  if (roundA !== null && roundB !== null && roundA !== roundB) {
    return { score: 0, reasons: ["round_conflict"] };
  }

  // Women's race vs open/men's race the same day (UMAG/Poreč Classic)
  if (genderConflict(a.name, b.name)) {
    return { score: 0, reasons: ["gender_conflict"] };
  }

  // Distinct named series at the same venue (Kids Cup vs iXS DHC, AYC vs MLA, …)
  if (aliasesA.length && aliasesB.length && !sharedAlias) {
    return { score: 0, reasons: ["series_conflict"] };
  }

  if (a.fingerprint && b.fingerprint && a.fingerprint === b.fingerprint && datesOk) {
    return { score: 100, reasons: ["fingerprint"] };
  }

  // A race listed only as "United Kingdom" or "Steiermark" says nothing about
  // where it is, so a shared weekend and a shared name are allowed to stand in
  // for a shared venue — a country centroid and the town it contains are the
  // same race described twice. Across a border they are not: this override put
  // "Scottish Enduro Series Round 4" at Fort William into the Czech Enduro
  // Series, on the strength of one word of the title and a shared weekend.
  if (
    !near &&
    !countriesConflict(a, b) &&
    datesOk &&
    (isGarbagePlace(a.placeText) || isGarbagePlace(b.placeText)) &&
    (sharedAlias || sim >= 0.55 || weakA || weakB)
  ) {
    near = true;
    reasons.push("place_unknown_same_weekend");
  }

  /*
   * A race-detail page an organiser has reused. TBC série reshuffled its 2026
   * calendar and kept the pages: zavod-211 said "Tábor, 25. 10." and now says
   * "Vimperk, 14. 11.". The page is the same; the race on it is not. A page
   * that moves its race by weeks and to another town has changed races, and
   * no title can vouch for it — place-only titles in one series reduce to
   * the series name and agree with each other perfectly.
   */
  if (
    sameUrl &&
    !datesOk &&
    daysBetween(a.startDate, b.startDate) > 3 &&
    !near &&
    !isGarbagePlace(a.placeText) &&
    !isGarbagePlace(b.placeText) &&
    (a.placeText || (a.lat != null && a.lng != null)) &&
    (b.placeText || (b.lat != null && b.lng != null))
  ) {
    return { score: 0, reasons: ["same_url_other_race"] };
  }

  // --- URL (strong, but still need plausible dates for multi-year reuse of pages)
  if (sameUrl) {
    score += 45;
    reasons.push("same_url");
    if (datesOk) {
      score += 20;
      reasons.push("dates_ok");
    } else if (daysBetween(a.startDate, b.startDate) <= 3) {
      score += 10;
      reasons.push("dates_near");
    }
  }

  // --- Date
  if (!sameUrl) {
    if (!datesOk) {
      return { score: 0, reasons: ["dates_too_far"] };
    }
    score += sameDay ? 18 : 12;
    reasons.push(sameDay ? "same_day" : "weekend");
  } else if (datesOk && !reasons.includes("dates_ok")) {
    score += 12;
    reasons.push("dates_ok");
  }

  // --- Place
  if (near) {
    score += 22;
    reasons.push("same_place");
  }

  // --- Name / series
  if (ca && cb && ca === cb) {
    score += 28;
    reasons.push("same_canonical_name");
  } else {
    if (sharedAlias && near && sameDay) {
      // Same series + venue + day (Hynek listing vs official calendar).
      // Consecutive cup rounds share branding — do not merge across the weekend.
      score += 24;
      reasons.push("series_alias");
    } else if (sharedAlias && near && datesOk) {
      // Multi-day listing (Fri–Sat) vs Sunday-only mirror of the same race.
      score += 16;
      reasons.push("series_alias");
    } else if (sharedAlias) {
      score += 8;
      reasons.push("series_alias_weak");
    }

    // Always record similarity for merge gates — series_alias must not hide it.
    if (sim >= 0.88) {
      if (!reasons.includes("series_alias")) score += 26;
      else score += 4;
      reasons.push("name_sim_high");
    } else if (sim >= 0.55) {
      if (!reasons.includes("series_alias") && !reasons.includes("series_alias_weak")) {
        score += 14;
      } else {
        score += 4;
      }
      reasons.push("name_sim_mid");
    } else if (sim >= 0.35) {
      if (!reasons.includes("series_alias") && !reasons.includes("series_alias_weak")) {
        score += 6;
      }
      reasons.push("name_sim_low");
    }
  }

  /*
   * The same round number, at one venue, on the same weekend. One calendar
   * calls it "10. závod allwyn Českého poháru" across two days, another
   * "Allwyn BMX Czech Cup - Round 10" on the Sunday; nothing in the words they
   * share is enough on its own, and the digit they share is the whole answer.
   */
  if (near && datesOk && roundA !== null && roundA === roundB) {
    score += 14;
    reasons.push("same_round");
  }

  // Weak title ("UCI C1") absorbed into richer title at same place/weekend
  if (near && datesOk && (weakA || weakB)) {
    const strong = fold(weakA ? b.name : a.name);
    const weak = fold(weakA ? a.name : b.name);
    if (
      strong.includes(weak) ||
      (/uci\s*c[1-3]|uci\s*hc/.test(strong) && /uci\s*c[1-3]|uci\s*hc/.test(weak))
    ) {
      score += 18;
      reasons.push("weak_name_absorbed");
    }
  }

  // Place-only title vs "Cyklokros Litvínovice" / "TBC — Litvínovice" at same venue
  if (near && sameDay && !reasons.includes("same_canonical_name")) {
    const placeTok = sharedPlaceTitleToken(a, b);
    if (placeTok) {
      const placeOnlyA = isPlaceOnlyTitle(a.name, a.placeText);
      const placeOnlyB = isPlaceOnlyTitle(b.name, b.placeText);
      const formatA = hasVenueFormatHint(a);
      const formatB = hasVenueFormatHint(b);
      if ((placeOnlyA && formatB) || (placeOnlyB && formatA)) {
        score += 14;
        reasons.push("venue_format_mirror");
      }
    }
  }

  /*
   * Same national championship, two languages. Federations keep the local name;
   * UCI/aggregator calendars translate it. Require a shared country token and a
   * shared discipline family so "Mistrzostwa Polski XCM" does not eat a road
   * national championship staged at the same ski centre.
   */
  const natA = nationalChampionshipTokens(a.name);
  const natB = nationalChampionshipTokens(b.name);
  const sharedNat = natA.find((t) => natB.includes(t));
  if (
    sharedNat &&
    near &&
    sameDay &&
    sharesDisciplineFamily(a.disciplines, b.disciplines) &&
    !reasons.includes("same_canonical_name")
  ) {
    score += 22;
    reasons.push("national_championship_mirror");
  }

  /*
   * One venue, one day, one discipline — recorded, and worth nothing.
   *
   * It reads like the answer to the cases titles cannot solve: "Časovka do
   * vrchu Český Krumlov" and "Časovka na Kleť" are one time trial up one hill,
   * and nothing in their names says so. But run over the catalogue it pairs
   * eighty listings and only about half are real — "Giro della Lunigiana" with
   * "Giro del Veneto", four Eschborn side events with the youth cup they run
   * beside, three audax rides that share a village hall. Towns hold more than
   * one bike race on a Sunday, and a merge cannot be taken back.
   *
   * So the signal is carried, not spent: enough to gather a review list from,
   * never enough to join two races on its own.
   */
  if (near && sameDay && sharesDisciplineFamily(a.disciplines, b.disciplines)) {
    reasons.push("same_discipline");
  }

  // Substring fallback
  const na = normalizeName(a.name);
  const nb = normalizeName(b.name);
  if (
    near &&
    na &&
    nb &&
    (na.includes(nb) || nb.includes(na)) &&
    Math.min(na.length, nb.length) >= 6 &&
    !reasons.includes("same_canonical_name")
  ) {
    score += 10;
    reasons.push("name_substring");
  }

  // Name-only matches without place/URL are too risky
  if (!near && !sameUrl && score < 70) {
    score = Math.min(score, DEDUP_THRESHOLD - 1);
    reasons.push("needs_place_or_url");
  }

  return { score, reasons };
}

/**
 * Do two races sit in the same discipline family?
 *
 * Compared by family rather than by leaf, because one source says "XCO" where
 * another says "MTB" for the same start line. Unknown on either side is not a
 * match: absence of a tag is not evidence of agreement.
 */
export function sharesDisciplineFamily(
  a: string[] | null | undefined,
  b: string[] | null | undefined,
): boolean {
  if (!a?.length || !b?.length) return false;
  const famA = new Set(a.map((d) => disciplineFamily(d)));
  const famB = b.map((d) => disciplineFamily(d));
  return famB.some((f) => famA.has(f));
}

/**
 * Two calendars can classify the same event as different sports (Bike Days im
 * Schnabelholz was both road and MTB). Never merge on this signal. Hold a new
 * insertion for identity review if the normal scorer couldn't settle it.
 * Preserve round, age and format tokens, even those canonicalisation drops.
 */
export function needsSameTitleReview(a: DedupEvent, b: DedupEvent): boolean {
  if (a.startDate.slice(0, 10) !== b.startDate.slice(0, 10)) return false;
  const title = (s: string) => fold(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const key = title(a.name);
  if (key.length < 8 || key !== title(b.name) || isWeakRaceName(a.name)) return false;
  if (urlsOverlap(a.urls, b.urls)) return true;
  if (!a.countryCode || !b.countryCode || countriesConflict(a, b)) return false;
  // Federation and organiser mirrors can disagree about a tour’s start
  // town and link to different languages of its own site. This is only
  // supporting evidence when the full title, day and country already agree.
  if (a.urls?.[0] && b.urls?.[0]) {
    try {
      const host = (url: string) => new URL(url).hostname.replace(/^www\./, "");
      const site = host(a.urls[0]);
      if (site && site === host(b.urls[0]) && !GENERIC_HOST_PATH.test(site)
          && !CALENDAR_URL_PATH.test(site)) return true;
    } catch { /* malformed links give no evidence */ }
  }
  const first = title(a.placeText ?? ""), second = title(b.placeText ?? "");
  if (!first || !second || isGarbagePlace(first) || isGarbagePlace(second)) return false;
  return first === second || (first.length >= 4 && (` ${second} `).includes(` ${first} `))
    || (second.length >= 4 && (` ${first} `).includes(` ${second} `));
}

export function isLikelyDuplicate(a: DedupEvent, b: DedupEvent): boolean {
  return scoreDuplicate(a, b).score >= DEDUP_THRESHOLD;
}

export function assessDuplicate(a: DedupEvent, b: DedupEvent): DedupScore & { decision: "match" | "review" | "distinct" } {
  const result = scoreDuplicate(a, b);
  return { ...result, decision: hasIdentityConflict(result.reasons) || result.score === 0
    ? "distinct" : result.score >= DEDUP_THRESHOLD ? "match" : "review" };
}

/**
 * Highest-scoring duplicate among candidates, or null.
 *
 * Taking the *best* match instead of the first one above the threshold matters:
 * when a new listing weakly matches an old row while a better row exists, the
 * first-match behaviour welds it to the wrong event and leaves the good pair
 * behind as a permanent duplicate.
 */
export function pickBestDuplicate<T>(
  incoming: DedupEvent,
  candidates: { row: T; event: DedupEvent }[],
): { row: T; score: number; reasons: string[] } | null {
  const matches = new Map<unknown, { row: T; score: number; reasons: string[] }>();
  for (const c of candidates) {
    const { score, reasons, decision } = assessDuplicate(incoming, c.event);
    if (decision !== "match") continue;
    const key = c.row && typeof c.row === "object" && "id" in c.row ? c.row.id : c.row;
    const held = matches.get(key);
    if (!held || score > held.score) matches.set(key, { row: c.row, score, reasons });
  }
  const ranked = [...matches.values()].sort((a, b) => b.score - a.score);
  const best = ranked[0];
  if (!best) return null;
  const next = ranked[1];
  // Do not attach a new source arbitrarily when two different rows are tied.
  // An exact, conflict-checked fingerprint may outrank a fuzzy match outright.
  if (next && best.score === next.score && !(best.reasons.includes("fingerprint") && !next.reasons.includes("fingerprint"))) return null;
  return best;
}

/** Every ISO day an event occupies, capped so broken end_dates cannot explode. */
export function spanDays(span: DateSpan, maxDays = 12): string[] {
  const start = parseDay(span.startDate);
  const end = parseDay(span.endDate || span.startDate);
  const lo = Math.min(start, end);
  const hi = Math.min(Math.max(start, end), lo + maxDays - 1);
  const out: string[] = [];
  for (let d = lo; d <= hi; d++) {
    out.push(new Date(d * 86_400_000).toISOString().slice(0, 10));
  }
  return out;
}

/**
 * Which round of a cup a name says it is.
 *
 * A season's rounds share everything a duplicate shares — the cup's name, the
 * venue, often the same weekend, because a cup runs Saturday and Sunday at one
 * track. "Allwyn BMX Czech Cup - Round 9" and "Round 10" are the same words
 * apart from a digit, and the canonical form drops leading numbers, so they
 * scored as one race at 54 against a threshold of 50. They are two races, a
 * day apart, and one of them was going to be eaten.
 *
 * Only a number that says which round it is counts. "29. Internationales MTB
 * XCO" is an edition, "3x Kolem Kalicha" is a route; both are left alone
 * because neither is followed by a word meaning round.
 */
const ROUND_PATTERNS = [
  /\b(\d{1,2})\s*[.°]?\s*(kolo|zavod|závod|prova|runda|round|rd)\b/i,
  /\b(?:round|kolo|runda|prova|rd|leg|round)\s*#?\s*(\d{1,2})\b/i,
  /#\s*(\d{1,2})\b/,
];

export function roundNumber(name: string): number | null {
  const text = fold(name).replace(/\s+/g, " ");
  // The official adapter labels rounds "CX Bundesliga 10 — Vaihingen".
  // The bare number after this specific series is a round, not its edition.
  const bundesliga = text.match(/\bcx bundesliga (\d{1,2})\s*(?:[—–-]|$)/);
  if (bundesliga && Number(bundesliga[1]) >= 1 && Number(bundesliga[1]) <= 40) return Number(bundesliga[1]);
  for (const re of ROUND_PATTERNS) {
    const m = text.match(re);
    if (!m) continue;
    const digits = m.slice(1).find((g) => g && /^\d+$/.test(g));
    if (!digits) continue;
    const n = Number(digits);
    if (n >= 1 && n <= 40) return n;
  }
  return null;
}

/**
 * Conflicting race formats → not the same event even at one venue.
 *
 * Two things were wrong with this list. It held `dh` and `downhill` as separate
 * formats, so a national championship called "DHI" and the venue's own
 * "Todtnau Downhill" — same day, same coordinates — were read as a conflict and
 * the pair was thrown out before it could even be put to a person. And it
 * matched by substring, so `dh` was a format token inside Sandhausen and
 * Nordhausen, and `cyclo` inside "cycling".
 *
 * A format is a group of names for one thing, matched as whole words.
 */
const FORMAT_ALIASES: { format: string; re: RegExp }[] = [
  { format: "bmx_racing", re: /\bbmx\s+racing\b/ },
  { format: "bmx_freestyle", re: /\bfreestyle\b|\bpark\s+(?:and\s+)?flatland\b/ },
  { format: "dh", re: /\b(dh|dhi|downhill|sjezd)\b/ },
  { format: "xcm", re: /\b(xcm|maraton\w*|marathon)\b/ },
  { format: "xco", re: /\b(xco|xcr)\b/ },
  { format: "xcc", re: /\b(xcc|short\s?track)\b/ },
  { format: "xce", re: /\b(xce|eliminator|eliminatorem)\b/ },
  { format: "enduro", re: /\benduro\b/ },
  { format: "gravel", re: /\bgravel\b/ },
  { format: "cx", re: /\b(cx|cyclocross|cyclo-?cross|cyklokros|ciclocross|veldrit)\b/ },
  { format: "tt", re: /\b(casovka|casovce|time\s?trial|zeitfahren|cronometro)\b/ },
  { format: "biathlon", re: /\bbiatlon\b/ },
];

/** Every format a title names, as whole words, with synonyms collapsed. */
export function raceFormats(name: string): string[] {
  const text = fold(name)
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return FORMAT_ALIASES.filter((f) => f.re.test(text)).map((f) => f.format);
}

export function formatConflict(aName: string, bName: string): boolean {
  const ta = raceFormats(aName);
  const tb = raceFormats(bName);
  if (!ta.length || !tb.length) return false;
  return !ta.some((t) => tb.includes(t));
}

function genderConflict(aName: string, bName: string): boolean {
  const lady = /\b(ladies|women|donne|žen|zeny|femminile|female)\b/i;
  return lady.test(aName) !== lady.test(bName);
}

/** Prefer a human-useful title over class-only or English stub. */
/**
 * Pick the better of two titles for the same race.
 *
 * `placeText` matters more than it looks. Merges used to choose on length and
 * series tokens alone, so a round could inherit a title naming a different
 * venue: the Nové Město round of the Czech Cup ended up called "Český pohár XCO
 * Bedřichov" — a real round, 300 km and three months away. A title that names
 * where the race actually is beats one that names somewhere else.
 *
 * A slice of page text never wins. A date-first scrape named rows "> Sa, |
 * 09.00&ndash;17.00 Uhr MUD MASTER CYCLOCROSS Mittelk&auml;rnten von Mountain
 * Sport Union Kl"; on length alone
 * that beat "MUD MASTER CYCLOCROSS Mittelkärnten" in every merge and on every
 * watcher run, so the federation's clean title could never take the row back.
 */
export function preferEventName(a: string, b: string, placeText?: string | null): string {
  const place = fold(placeText ?? "")
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 4);
  const score = (n: string) => {
    let s = n.trim().length;
    if (looksLikeTextFragment(n)) s -= 1000;
    if (isWeakRaceName(n)) s -= 40;
    if (/^\d{1,2}\.\s/.test(n.trim())) s -= 35;
    if (seriesAliasTokens(n).length) s += 25;
    if (/[áčďéěíňóřšťúůýž]/i.test(n) || /\bčp\b/i.test(n)) s += 8;
    if (/\bostrava|praha|brno|plzen|liberec\b/i.test(n)) s += 10;
    if (place.length) {
      const folded = fold(n);
      s += place.some((t) => folded.includes(t)) ? 60 : 0;
    }
    return s;
  };
  return score(a) >= score(b) ? a : b;
}

export function mergeDateSpan(a: DateSpan, b: DateSpan): { startDate: string; endDate: string } {
  const dates = [a.startDate, a.endDate || a.startDate, b.startDate, b.endDate || b.startDate]
    .filter(Boolean)
    .map((d) => d!.slice(0, 10))
    .sort();
  return { startDate: dates[0], endDate: dates[dates.length - 1] };
}

/** Prefer higher race classification when merging. */
const LEVEL_RANK: Record<string, number> = {
  local: 1,
  regional: 2,
  national: 3,
  continental: 4,
  international: 5,
  world_cup: 6,
  european_championship: 7,
  world_championship: 8,
};

/**
 * Merge the stored level with a freshly classified one.
 *
 * Highest rank normally wins, because one source often knows a round is a World
 * Cup while another lists it as a local race. That is wrong in one direction:
 * a level the classifier inflated by mistake could never be corrected, since the
 * bad value always outranked the good one. Pass `bIsConfident` when the incoming
 * level came from an unambiguous marker — then it wins outright, downward too.
 */
export function preferLevel(
  a: { level?: string | null; uciClass?: string | null; classLabel?: string | null },
  b: { level?: string | null; uciClass?: string | null; classLabel?: string | null },
  bIsConfident = false,
): { level: string; uciClass: string | null; classLabel: string | null } {
  const ra = LEVEL_RANK[a.level || ""] ?? 0;
  const rb = LEVEL_RANK[b.level || ""] ?? 0;
  const winner = bIsConfident ? b : ra >= rb ? a : b;
  return {
    level: winner.level || "local",
    uciClass: winner.uciClass || a.uciClass || b.uciClass || null,
    classLabel: winner.classLabel || a.classLabel || b.classLabel || null,
  };
}
