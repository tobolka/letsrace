import { TILE, TileText, TileGrid } from "./browse-ui";
import Link from "next/link";
import { Baby, Bike, CalendarDays, CalendarHeart, Users } from "lucide-react";
import type { Locale } from "@/lib/i18n/messages";
import { counted } from "@/lib/seo";
import { collectionCopy, collectionFixedCountry, COLLECTION_SLUGS } from "@/lib/race-collections";
import { collectionPath } from "@/lib/localized-paths";
import { listCollectionSummaries } from "@/lib/race-collection-data";

const ICONS = { "cz-2027": CalendarDays, "cz-mtb-2027": Bike, "kids-2027": Baby, kids: Baby, "kids-weekend": CalendarHeart, youth: Users, amateur: Bike, "road-amateur": Bike, weekend: CalendarDays };

export async function CollectionGrid({ locale, countryCode }: { locale: Locale; countryCode?: string }) {
  const summaries = await listCollectionSummaries().catch(() => []);
  const copy = collectionCopy[locale];
  return (
    <TileGrid title={copy.heading} className="mt-6">
      {COLLECTION_SLUGS.map((slug) => {
        const fixed = collectionFixedCountry(slug);
        if (fixed && countryCode && fixed !== countryCode) return null;
        const Icon = ICONS[slug];
        const summary = summaries.find((s) => s.slug === slug && s.countryCode === (fixed ? null : countryCode ?? null));
        return (
          <Link key={slug} href={`/${locale}/${collectionPath(locale, slug, countryCode)}`} className={TILE}>
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground/75 sm:size-10"><Icon className="size-[18px]" aria-hidden /></span>
            <TileText name={copy.collections[slug].label} count={summary ? counted(summary.count, "race", locale) : ""} />
          </Link>
        );
      })}
    </TileGrid>
  );
}
