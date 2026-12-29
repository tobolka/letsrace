import type { Locale } from "@/lib/i18n/messages";

type FaqItem = { q: string; a: string };

const CZ_HUB_FAQS: Record<"cz" | "mtb" | "road" | "gravel" | "cx" | "kids", FaqItem[]> = {
  cz: [
    {
      q: "Potřebuji na cyklistický závod v Česku licenci ČSC?",
      a: "Na většinu hobby závodů, MTB maratonů, gravelových akcí i amatérských lig (např. SAL, SPAC, Kolo pro život, Prima CUP) licenci nepotřebuješ — stačí se přihlásit jako příchozí. Licence Českého svazu cyklistiky je nutná hlavně pro Český pohár (XCO, silnice, cyklokros) a Mistrovství ČR.",
    },
    {
      q: "Jaké jsou dětské a mládežnické kategorie v roce 2027?",
      a: "V sezóně 2027 odpovídají mládežnické kategorie ročníkům narození: U9 (2019–2020), U11 (2017–2018), U13 mladší žáci (2015–2016), U15 starší žáci (2013–2014), U17 kadeti (2011–2012) a U19 junioři (2009–2010). Přesné dělení vždy ověř v propozicích konkrétního závodu.",
    },
    {
      q: "Kdy se vyplatí přihlásit na závod?",
      a: "Většina českých seriálů a maratonů má odstupňované startovné — nejnižší cena bývá 1–3 měsíce před startem a online přihlášky se zpravidla uzavírají 2 až 5 dnů před závodem. Na detailu každého závodu hlídáme termín uzávěrky i přímý odkaz na propozice.",
    },
    {
      q: "Jak najdu závody blízko svého bydliště?",
      a: "Na stránce Česka si můžeš rozkliknout konkrétní kraj, měsíc sezóny nebo disciplínu, případně otevřít všechny závody na mapě a filtrovat podle dojezdové vzdálenosti a věkové kategorie.",
    },
  ],
  mtb: [
    {
      q: "Jaký je rozdíl mezi MTB maratonem (XCM), XCO a enduro závody?",
      a: "MTB maraton (XCM) se jede na jeden dlouhý okruh (typicky 30–100 km) a je otevřený i hobby jezdcům. XCO (cross-country) se jezdí na kratších technických okruzích na přesný počet kol. Enduro kombinuje nezávodní výjezdy a měřené sjezdové rychlostní zkoušky.",
    },
    {
      q: "Které jsou největší MTB seriály v Česku v roce 2027?",
      a: "Pro širokou veřejnost jsou největší Kolo pro život a Prima CUP, pro technické tratě Český pohár MTB (XCO) a Pražský MTB pohár, a pro sjezdověji laděné jezdce Česká Enduro Série a Blinduro.",
    },
  ],
  road: [
    {
      q: "Kde můžu v Česku závodit na silničním kole bez licence?",
      a: "Pro amatéry bez licence existuje řada silničních závodů a časovek: seriály RoadCup, L'Etape Czech Republic, Severočeská amatérská liga (SAL), Slezský pohár (SPAC) nebo Jihočeská a Západočeská amatérská liga.",
    },
    {
      q: "Jaké typy silničních závodů najdu v kalendáři?",
      a: "Kalendář rozlišuje hromadné silniční závody, gran fonda (dlouhé maratony s uzavřenými či zabezpečenými silnicemi), časovky jednotlivců, časovky do vrchu a městská kritéria.",
    },
  ],
  gravel: [
    {
      q: "Jak probíhají gravelové závody v Česku?",
      a: "Gravel závody kombinují zpevněné lesní a polní cesty s asfaltovými přejezdy. Část akcí má klasický hromadný start a měřený čas (např. Gravel Tour Vír, UCI Gravel nebo gravel trasy Kola pro život), část jede ve formátu měřených segmentů (Gravel Blinduro) nebo bez podpory (ultra/bikepacking).",
    },
    {
      q: "Potřebuji na gravel závod speciální gravel kolo?",
      a: "Na většině českých hobby gravel závodů pořadatelé povolují gravel i cyklokrosová kola a často i horská kola (někdy v samostatné kategorii). Konkrétní pravidla pro šířku plášťů a řídítka vždy uvádějí propozice.",
    },
  ],
  cx: [
    {
      q: "Kdy se v Česku jezdí cyklokrosová sezóna?",
      a: "Cyklokrosová sezóna běží od konce září do poloviny ledna, kdy vrcholí Mistrovství ČR v cyklokrosu. Závody se konají téměř každý víkend včetně dětských, mládežnických, masters i open kategorií.",
    },
    {
      q: "Můžu si cyklokros vyzkoušet na horském kole?",
      a: "V hobby a dětských kategoriích regionálních pohárů (např. Táborský pohár, Ostravský pohár) bývá horské kolo běžně povolené. V elitních a svazových kategoriích ČP platí technická pravidla UCI pro šířku plášťů a berany.",
    },
  ],
  kids: [
    {
      q: "Od kolika let můžou děti závodit na kole?",
      a: "Na mnoha českých MTB a dětských pohárech startují už děti od 3–4 let na odrážedlech, od 6 let pak v kategoriích U9 a U11 na krátkých bezpečných okruzích.",
    },
    {
      q: "Jak zjistím, do které kategorie dítě v roce 2027 patří?",
      a: "V cyklistice rozhoduje kalendářní rok narození, nikoliv přesný den narozenin. V sezóně 2027 platí rozdělení podle tabulky níže; přesný seznam kategorií najdeš u každého závodu přímo z propozic.",
    },
  ],
};

const KIDS_2027_ROWS = [
  { cat: "Odrážedla / nejmladší", years: "2021 a mladší", age: "do 6 let" },
  { cat: "U9 (předžáci)", years: "2019 – 2020", age: "7 – 8 let" },
  { cat: "U11 (mladší žáci I)", years: "2017 – 2018", age: "9 – 10 let" },
  { cat: "U13 (mladší žáci II)", years: "2015 – 2016", age: "11 – 12 let" },
  { cat: "U15 (starší žáci)", years: "2013 – 2014", age: "13 – 14 let" },
  { cat: "U17 (kadeti / kadetky)", years: "2011 – 2012", age: "15 – 16 let" },
  { cat: "U19 (junioři / juniorky)", years: "2009 – 2010", age: "17 – 18 let" },
];

export function CzHubGuide({
  locale,
  topic,
  showKidsTable = false,
}: {
  locale: Locale;
  topic: keyof typeof CZ_HUB_FAQS;
  showKidsTable?: boolean;
}) {
  if (locale !== "cs") return null;
  const faqs = CZ_HUB_FAQS[topic];
  if (!faqs?.length) return null;

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((item) => ({
      "@type": "Question",
      name: item.q,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.a,
      },
    })),
  };

  return (
    <section className="mt-12 border-t border-border pt-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c") }} />

      {showKidsTable && (
        <div className="mb-8">
          <h2 className="mb-3 text-lg font-semibold">Věkové kategorie dětí a mládeže 2027 (ročníky narození)</h2>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="bg-surface text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Kategorie</th>
                  <th className="px-3 py-2 font-medium">Ročník narození</th>
                  <th className="px-3 py-2 font-medium">Věk v roce 2027</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {KIDS_2027_ROWS.map((row) => (
                  <tr key={row.cat}>
                    <td className="px-3 py-2 font-medium">{row.cat}</td>
                    <td className="px-3 py-2">{row.years}</td>
                    <td className="px-3 py-2 text-muted-foreground">{row.age}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <h2 className="mb-4 text-lg font-semibold">Časté dotazy</h2>
      <dl className="space-y-4">
        {faqs.map((item) => (
          <div key={item.q} className="rounded-lg border border-border bg-surface/60 p-4">
            <dt className="font-medium text-foreground">{item.q}</dt>
            <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{item.a}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
