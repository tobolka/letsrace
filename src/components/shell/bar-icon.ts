/**
 * One look for every action icon in a page's top bar (share, map, directions,
 * save): a bare glyph of one size and line in an equal round target, like a
 * phone's own toolbar. Use with `variant="ghost" size="icon-lg"` (40px, 44px on
 * touch). Outlined boxes of different widths looked dropped in.
 */
export const BAR_ICON = "rounded-full text-foreground active:bg-muted [&_svg]:size-5! [&_svg]:stroke-[1.75]";

/** The bar's icon row: the last glyph lines up with the page edge (half the target minus half the glyph). */
export const BAR_ICON_ROW = "flex items-center gap-0.5 -mr-2.5 [@media(pointer:coarse)]:-mr-3";
