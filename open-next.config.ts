import { defineCloudflareConfig } from "@opennextjs/cloudflare"
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache"
import { withRegionalCache } from "@opennextjs/cloudflare/overrides/incremental-cache/regional-cache"

// Persist Next.js incremental & unstable_cache entries in R2 (`letsrace-inc-cache`)
// fronted by Cloudflare's regional Cache API so Worker misses don't re-hit Supabase.
export default defineCloudflareConfig({
  incrementalCache: withRegionalCache(r2IncrementalCache, { mode: "long-lived" }),
})
