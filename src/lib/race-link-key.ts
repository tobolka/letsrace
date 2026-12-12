/** Ignore a www alias, preserving document paths, query strings and #sections. */
export function raceLinkKey(url: string) {
  return url.replace(/^(https?:\/\/)www\./i, "$1");
}
