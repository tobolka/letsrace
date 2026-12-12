import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { braveSearch } from "@/lib/catalog/brave";
import { serperAvailable, serperSearch } from "@/lib/catalog/serper";
import { searxngSearch } from "@/lib/catalog/searxng";
import { askWithSearch, llmAvailable, SONNET } from "@/lib/llm/anthropic";
import { fetchPage } from "@/lib/watcher/http";
import { combineExtractedEvents, extractEvents, type ExtractResult } from "@/lib/watcher/core";
import { extractWithLlm } from "@/lib/watcher/extractors/llm-calendar";
import { askOpenAIWithSearch } from "@/lib/llm/openai-search";
import { hostnameOf, mapPool, withHostGate } from "@/lib/watcher/pool";
import { organizerLinks } from "./organizer-links";
import { discoveryUrl, groundedHints, hash } from "./plan";
import { DiscoveryStore, type ReadTask, type Task } from "./store";
import { DISCOVERY_SEARCH_SYSTEM as SYSTEM } from "./prompt";

type SearchOutput = { actualProvider?: "serper" | "searxng"; urls: string[]; hints: ReturnType<typeof groundedHints>; searches: number; costUsd: number; raw: unknown };
type Document = { html: string; status: number; hash: string; finalUrl?: string; fetchedAt: string; contentType?: string | null };
export type DiscoveryDependencies = {
  search: (task: Task & { kind: "search" }) => Promise<SearchOutput>;
  fetch: (url: string) => Promise<Document>;
  extract: (url: string, html: string, deadline: number) => Promise<ExtractResult>;
};

function dependencies(ai: boolean, deadline?: number): DiscoveryDependencies {
  return {
    search: async task => {
      if (task.spec.provider === "brave") {
        const hits = await braveSearch(task.spec.query, { country: task.spec.country, count: 20 });
        return { urls: hits.map(h => h.url), hints: [], searches: 1, costUsd: 0, raw: hits };
      }
      if (task.spec.provider === "serper") {
        const hits = await serperSearch(task.spec.query, { country: task.spec.country, count: 20 });
        return { urls: hits.map(h => h.url), hints: [], searches: 1, costUsd: 0, raw: hits };
      }
      if (task.spec.provider === "searxng") {
        const fallback = serperAvailable() && Number(process.env.SERPER_SEARCH_LIMIT ?? 0) > 0;
        const opts = { country: task.spec.country, count: 20 };
        let hits: Awaited<ReturnType<typeof searxngSearch>> | undefined;
        try {
          hits = await searxngSearch(task.spec.query, opts);
        } catch (error) {
          if (!fallback) throw error;
        }
        if (hits?.length || !fallback) {
          return { urls: (hits ?? []).map(h => h.url), hints: [], searches: 1, costUsd: 0, raw: hits, actualProvider: "searxng" };
        }
        const google = await serperSearch(task.spec.query, opts);
        return { urls: google.map(h => h.url), hints: [], searches: 2, costUsd: 0, raw: google, actualProvider: "serper" };
      }
      if (!ai) throw new Error("ai_search_unavailable: AI disabled");
      if (task.spec.provider !== "openai" && !llmAvailable()) throw new Error("ai_search_unavailable: credentials missing");
      const result = task.spec.provider === "openai"
        ? await askOpenAIWithSearch<{ races?: unknown }>({ system: SYSTEM, user: task.spec.query, maxSearches: 6 })
        : await askWithSearch<{ races?: unknown }>({ system: SYSTEM, user: task.spec.query, model: SONNET, maxSearches: 6, maxTokens: 6000 });
      const hints = groundedHints(result.json?.races, result.results.map(r => r.url));
      // Keep *every* actual search result, including ones the answer omitted.
      return { urls: result.results.map(r => r.url), hints, searches: result.searches, costUsd: result.usage.costUsd, raw: result };
    },
    fetch: async url => {
      const remaining = deadline ? deadline - Date.now() - 2_000 : 15_000;
      const timeoutMs = Math.max(2_000, Math.min(15_000, remaining));
      return { ...await fetchPage(url, { timeoutMs, retries: 0 }), fetchedAt: new Date().toISOString() };
    },
    extract: async (url, html, deadline) => {
      const parsed = await extractEvents(url, html, { ai: false, render: false, deadline });
      if (!ai || !llmAvailable()) return parsed;
      // An adapter returning some rows is not evidence that the next season
      // was completely read. This independent lane audits the same snapshot.
      const read = await extractWithLlm(url, html, { deadline, maxChunks: 2 });
      const events = combineExtractedEvents(parsed.events, read.events);
      return { events, strategy: `${parsed.strategy}+discovery-ai`, childUrls: [...new Set([...parsed.childUrls, ...read.childUrls])],
        confidence: events.length ? Math.min(...events.map(e => e.confidence)) : 0,
        complete: !read.truncated && (read.chunksRead > 0 || parsed.complete !== false),
        issues: [...(read.issues ?? []), ...(read.chunksRead === 0 ? parsed.issues ?? [] : []),
          ...Object.entries(read.rejectionReasons ?? {}).map(([reason, count]) => `rejected:${reason}:${count}`)], usage: read.usage,
        diagnostics: { chunksTotal: read.chunksTotal, chunksRead: read.chunksRead, cacheHits: read.cacheHits, proposed: read.proposed, rejected: read.rejected } };
    },
  };
}

/** Claim the highest-priority eligible read task whose normalized host is not currently active. */
async function claimReadForDistinctHost(
  store: DiscoveryStore,
  activeHosts: ReadonlySet<string>,
  now: number,
  leaseMs: number,
  lane?: ReadTask["lane"],
): Promise<{ task: (Task & { kind: "read" }) | null; hasEligible: boolean; hasOtherFreeHosts: boolean }> {
  return store.edit(state => {
    const hinted = new Set(state.hints.map(h => h.hint.url));
    const countrySuffix = `.${(state.country ?? "CZ").toLowerCase()}`;
    const priority = (t: Task & { kind: "read" }) =>
      (t.lane === "benchmark" && t.depth === 0 ? 1000 : 0)
      + Number(t.origins.some(origin => origin.startsWith("agent-discovery:"))) * 100
      + (t.depth === 0 ? 100 : t.depth === 1 ? 20 : 0)
      + Number(hinted.has(t.url)) * 40
      + Number(hostnameOf(t.url).endsWith(countrySuffix)) * 15
      + Number(t.url.includes(String(t.season))) * 2;
    const eligible = Object.values(state.tasks).filter((t): t is Task & { kind: "read" } =>
      t.kind === "read"
      && (!lane || t.lane === lane)
      && (((t.status === "pending" || t.status === "retry") && t.availableAt <= now) || (t.status === "running" && (t.leaseUntil ?? 0) <= now)),
    );
    if (!eligible.length) return { task: null, hasEligible: false, hasOtherFreeHosts: false };
    eligible.sort((a, b) => priority(b) - priority(a));
    const task = eligible.find(t => !activeHosts.has(hostnameOf(t.url)));
    if (!task) return { task: null, hasEligible: true, hasOtherFreeHosts: false };
    const chosenHost = hostnameOf(task.url);
    const hasOtherFreeHosts = eligible.some(t => {
      const host = hostnameOf(t.url);
      return host !== chosenHost && !activeHosts.has(host);
    });
    task.status = "running";
    task.token = randomUUID();
    task.leaseUntil = now + leaseMs;
    task.attempts++;
    return { task: structuredClone(task), hasEligible: true, hasOtherFreeHosts };
  });
}

export async function runDiscovery(store: DiscoveryStore, options: {
  directory: string; mode: "search" | "read"; max: number; maxSearchResults?: number; concurrency?: number; deadline: number;
  ai: boolean; log?: (line: string) => void; deps?: DiscoveryDependencies;
  lane?: "blind" | "benchmark"; searchIds?: ReadonlySet<string>;
}) {
  const deps = options.deps ?? dependencies(options.ai, options.deadline);
  await mkdir(join(options.directory, "documents"), { recursive: true });
  await mkdir(join(options.directory, "searches"), { recursive: true });

  // Serialize queue mutations in-process so workers do not contend on queue.json.lock or race on counters.
  let storeLock: Promise<unknown> = Promise.resolve();
  const withStoreLock = <T>(fn: () => Promise<T>): Promise<T> => {
    const next = storeLock.then(fn, fn);
    storeLock = next.catch(() => {});
    return next;
  };

  // Search provider calls stay sequential/rate-limited; reads fan out across distinct hosts.
  const concurrency = options.mode === "search" ? 1 : Math.max(1, options.concurrency ?? 4);
  const selectedUrls = new Set<string>();
  let claimed = 0;
  let epoch = 0;
  let noFreeHostAtEpoch = -1;
  let exhausted = false;
  const activeHosts = new Set<string>();
  const waiters = new Set<() => void>();
  const notify = () => {
    for (const wake of waiters) wake();
    waiters.clear();
  };
  const waitForSignal = () => new Promise<void>(resolve => {
    waiters.add(resolve);
  });
  const canContinue = () => claimed < options.max && Date.now() < options.deadline - 5000;

  try {
    await mapPool(Array.from({ length: concurrency }), concurrency, async () => {
      for (;;) {
        const next = await withStoreLock(async (): Promise<{ task: Task | null; waitPromise: Promise<void> | null }> => {
          if (!canContinue() || exhausted) return { task: null, waitPromise: null };
          if (options.mode === "search") {
            const task = await store.claim(["search"], Date.now(), 10 * 60_000, options.lane, options.searchIds);
            if (!task) {
              exhausted = true;
              notify();
              return { task: null, waitPromise: null };
            }
            claimed++;
            return { task, waitPromise: null };
          }

          if (epoch === noFreeHostAtEpoch) {
            return { task: null, waitPromise: activeHosts.size > 0 ? waitForSignal() : null };
          }

          const { task, hasEligible, hasOtherFreeHosts } = await claimReadForDistinctHost(store, activeHosts, Date.now(), 10 * 60_000, options.lane);
          if (task) {
            claimed++;
            activeHosts.add(hostnameOf(task.url));
            if (!hasOtherFreeHosts) noFreeHostAtEpoch = epoch;
            return { task, waitPromise: null };
          }
          if (!hasEligible && activeHosts.size === 0) {
            exhausted = true;
            notify();
            return { task: null, waitPromise: null };
          }
          noFreeHostAtEpoch = epoch;
          return { task: null, waitPromise: activeHosts.size > 0 ? waitForSignal() : null };
        });

        if (!next.task) {
          if (!next.waitPromise || !canContinue() || exhausted) return;
          await next.waitPromise;
          continue;
        }

        const task = next.task;
        options.log?.(`${task.kind === "search" ? task.spec.provider : task.lane}: ${task.kind === "search" ? task.spec.query : task.url}`);
        const host = task.kind === "read" ? hostnameOf(task.url) : null;
        try {
          if (task.kind === "search") {
            const result = await deps.search(task);
            const artifact = join(options.directory, "searches", `${task.id}-${task.attempts}.json`);
            await writeFile(artifact, JSON.stringify({ at: new Date().toISOString(), spec: task.spec, ...result }, null, 2));
            const unique = [...new Set(result.urls.map(discoveryUrl).filter((url): url is string => !!url))];
            // Repeated hits still carry provenance but must not crowd new sources out of the daily batch.
            const fresh = unique.filter(url => !selectedUrls.has(url)).slice(0, options.maxSearchResults);
            const urls = [...unique.filter(url => selectedUrls.has(url)), ...fresh];
            const provider = result.actualProvider ?? task.spec.provider;
            await withStoreLock(() => store.finish(task, { searches: result.searches, modelCostUsd: result.costUsd, results: result.urls.length,
              provider, selected: fresh.length, groundedHints: result.hints.length, artifact,
              providerCost: provider === "searxng" ? "Local" : ["brave", "serper"].includes(provider) ? "Search API billing is separate" : "Included in model cost" },
              { urls, hints: result.hints }));
            for (const url of fresh) selectedUrls.add(url);
            options.log?.(`search: ${provider} returned ${result.urls.length}, selected ${fresh.length} distinct sources`);
          } else {
            // Serialize the whole read per host, including local rendering, not just HTTP starts.
            await withHostGate(`discovery:${host}`, 300, async () => {
              const cache = join(options.directory, "documents", `${hash(task.url)}.json`);
              let document: Document | undefined;
              try {
                const previous = JSON.parse(await readFile(cache, "utf8")) as Document;
                if (Date.now() - Date.parse(previous.fetchedAt) < 24 * 3600_000 && previous.status === 200) document = previous;
              } catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT" && !(e instanceof SyntaxError)) throw e; }
              if (!document) {
                document = await deps.fetch(task.url);
                if (document.status !== 200) throw new Error(`source_http_${document.status}`);
                // Cache is a convenience; immutable evidence below is the source of truth.
                const temp = `${cache}.${task.token}.tmp`;
                await writeFile(temp, JSON.stringify(document));
                await rename(temp, cache);
              }
              const snapshot = join(options.directory, "documents", `${hash(task.url)}-${document.hash}.snapshot.json`);
              try { await writeFile(snapshot, JSON.stringify({ ...document, requestedUrl: task.url }), { flag: "wx" }); }
              catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
              if (/^image\//i.test(document.contentType ?? "") || /\.(?:jpe?g|png|gif|webp)(?:\?|$)/i.test(task.url)) throw new Error("image_source_requires_visual_reader");
              const result = await deps.extract(task.url, document.html, options.deadline);
              const events = result.events.filter(e => e.startDate.slice(0, 4) === String(task.season));
              // Extraction is not official-source/identity approval. Every candidate stays in review.
              const incomplete = result.complete === false;
              // Follow explicit navigation even when the homepage itself has no calendar rows.
              const follow = task.depth < 2 && !/application\/pdf/i.test(document.contentType ?? "")
                ? organizerLinks(document.html, document.finalUrl || task.url, task.season) : [];
              const urls = [...new Set([...result.childUrls, ...follow])];
              await withStoreLock(() => store.finish(task, { strategy: result.strategy, complete: !incomplete,
                issues: result.issues ?? [], extracted: events.length, otherSeason: result.events.length - events.length,
                modelCostUsd: result.usage?.costUsd ?? 0, diagnostics: result.diagnostics, snapshot },
              { urls, events, snapshot }, incomplete ? (result.issues?.join("; ") || "incomplete_read") : undefined));
            });
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          options.log?.(`deferred: ${message}`);
          await withStoreLock(() => store.finish(task, { error: message }, {}, message));
        } finally {
          if (host) {
            await withStoreLock(async () => {
              activeHosts.delete(host);
              epoch++;
              notify();
            });
          }
        }
      }
    });
  } finally {
    notify();
  }
  return store.snapshot();
}
