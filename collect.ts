/**
 * Collection engine: discovers new articles from the source registry (RSS/Atom/RDF) and GDELT.
 *
 * Flow per source: quota check -> robots-safe fetch with timeout and 2 retries (1 s / 2 s backoff) ->
 * parse -> normalise (canonical URL, UTC date, excerpt policy) -> INSERT .. ON CONFLICT DO NOTHING on
 * canonical URL (duplicate prevention). Failures increase `consecutiveFailures` and push `nextRetryAt`
 * out exponentially (15 min x 2^n, capped at 6 h). Every run is recorded in `ingestion_jobs`.
 * Collection never runs on visitor requests – only the scheduler, cron endpoint or admin button.
 */
import { and, eq, lte, ne, or, isNull } from "drizzle-orm";
import { db } from "@/db";
import { articles, ingestionJobs, sources } from "@/db/schema";
import { detectLanguage } from "@/modules/classification/language";
import { normalizeTitle, shortHash, slugify } from "@/utils/text";
import { canonicalizeUrl, validateExternalUrl } from "@/utils/url";
import { FetchError, safeFetch } from "./safe-fetch";
import { parseFeed } from "./parse-feed";
import { buildGdeltUrl, parseGdelt } from "./gdelt";
import { addUsage, canFetchSources } from "@/server/services/usage";
import { getRaw, getSettings, setRaw } from "@/server/services/settings";

export interface CollectionSummary {
  jobs: number;
  fetched: number;
  inserted: number;
  skipped: number;
  errors: number;
  note?: string;
}

let running = false;
const MAX_AGE_MS = 14 * 24 * 3600 * 1000;

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchWithRetry(url: string, attempts = 3) {
  let lastErr: unknown;
  for (let i = 0; i < attempts; i++) {
    if (!(await canFetchSources())) throw new FetchError("Daily source request limit reached", false);
    await addUsage("source_requests");
    try {
      return await safeFetch(url);
    } catch (e) {
      lastErr = e;
      await addUsage("failed_requests");
      if (e instanceof FetchError && !e.retryable) break;
      if (i < attempts - 1) await sleep(1000 * 2 ** i);
    }
  }
  throw lastErr;
}

function articleSlug(title: string, canonical: string) {
  return `${slugify(title, 60)}-${shortHash(canonical)}`;
}

/** Fetch + parse one registry source and store new articles. */
export async function collectSource(src: typeof sources.$inferSelect, trigger: string, maxItems: number): Promise<{ fetched: number; inserted: number; skipped: number }> {
  const [job] = await db.insert(ingestionJobs).values({ kind: "rss", sourceId: src.id, trigger }).returning({ id: ingestionJobs.id });
  const t0 = Date.now();
  try {
    const res = await fetchWithRetry(src.feedUrl);
    const feed = parseFeed(res.text, { maxItems, baseUrl: res.finalUrl });
    let inserted = 0;
    let skipped = feed.skipped;
    const now = new Date();
    for (const it of feed.items) {
      let canonical: string;
      try {
        canonical = canonicalizeUrl(it.url);
      } catch {
        skipped++;
        continue;
      }
      const publishedAt = it.publishedAt ?? now;
      if (now.getTime() - publishedAt.getTime() > MAX_AGE_MS) {
        skipped++;
        continue;
      }
      const excerpt = src.allowExcerpts ? it.description : null;
      const lang = detectLanguage(`${it.title}. ${excerpt ?? ""}`, src.language).language;
      const rows = await db
        .insert(articles)
        .values({
          sourceId: src.id,
          slug: articleSlug(it.title, canonical),
          guid: it.guid?.slice(0, 500) ?? null,
          url: it.url,
          canonicalUrl: canonical,
          title: it.title,
          titleNorm: normalizeTitle(it.title),
          excerpt,
          publishedAt,
          language: lang,
          qualityIssues: it.issues.filter((x) => x !== "missing_description"),
          searchText: `${it.title} ${excerpt ?? ""} ${src.name}`,
        })
        .onConflictDoNothing()
        .returning({ id: articles.id });
      if (rows.length) inserted++;
      else skipped++;
    }
    await db.update(sources).set({ lastSuccessAt: new Date(), lastCheckedAt: new Date(), lastError: null, consecutiveFailures: 0, nextRetryAt: null }).where(eq(sources.id, src.id));
    await db.update(ingestionJobs).set({ status: "success", finishedAt: new Date(), fetched: feed.items.length, inserted, skipped, message: `${feed.format} · ${Date.now() - t0} ms` }).where(eq(ingestionJobs.id, job.id));
    await addUsage("articles_ingested", inserted);
    return { fetched: feed.items.length, inserted, skipped };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : "Unknown error").slice(0, 300);
    const failures = src.consecutiveFailures + 1;
    const backoffMin = Math.min(360, 15 * 2 ** (failures - 1));
    await db.update(sources).set({ lastError: msg, lastCheckedAt: new Date(), consecutiveFailures: failures, nextRetryAt: new Date(Date.now() + backoffMin * 60000) }).where(eq(sources.id, src.id));
    await db.update(ingestionJobs).set({ status: "failed", finishedAt: new Date(), errors: 1, message: msg }).where(eq(ingestionJobs.id, job.id));
    throw e;
  }
}

/** GDELT: one query per run (rotating), publisher = article domain (low-reliability, headline-only). */
export async function collectGdelt(trigger: string): Promise<{ fetched: number; inserted: number; skipped: number } | null> {
  const settings = await getSettings();
  if (!settings.gdelt_enabled || settings.gdelt_queries.length === 0) return null;
  const cursor = await getRaw<number>("gdelt_cursor", 0);
  const q = settings.gdelt_queries[cursor % settings.gdelt_queries.length];
  await setRaw("gdelt_cursor", cursor + 1);
  const [job] = await db.insert(ingestionJobs).values({ kind: "gdelt", trigger, message: q.query }).returning({ id: ingestionJobs.id });
  try {
    if (!(await canFetchSources())) throw new Error("Daily source request limit reached");
    await addUsage("source_requests");
    const res = await safeFetch(buildGdeltUrl(q.query), { accept: "application/json", timeoutMs: 25000 });
    const items = parseGdelt(res.text).slice(0, 40);
    let inserted = 0;
    let skipped = 0;
    const domainSources = new Map<string, number>();
    for (const it of items) {
      let sid = domainSources.get(it.domain);
      if (!sid) {
        const key = `gd-${it.domain}`.slice(0, 80);
        const [row] = await db
          .insert(sources)
          .values({ key, name: it.domain, feedUrl: `https://${it.domain}/`, websiteUrl: `https://${it.domain}/`, type: "gdelt", language: it.language ?? q.language, reliability: "low", allowExcerpts: false, region: "global" })
          .onConflictDoNothing()
          .returning({ id: sources.id });
        sid = row?.id ?? (await db.select({ id: sources.id }).from(sources).where(eq(sources.key, key)).limit(1))[0]?.id;
        if (!sid) continue;
        domainSources.set(it.domain, sid);
      }
      const [srcRow] = await db.select({ enabled: sources.enabled }).from(sources).where(eq(sources.id, sid)).limit(1);
      if (!srcRow?.enabled) {
        skipped++;
        continue;
      }
      const canonical = canonicalizeUrl(it.url);
      const rows = await db
        .insert(articles)
        .values({
          sourceId: sid,
          slug: articleSlug(it.title, canonical),
          url: it.url,
          canonicalUrl: canonical,
          title: it.title,
          titleNorm: normalizeTitle(it.title),
          publishedAt: it.publishedAt,
          language: it.language ?? detectLanguage(it.title, q.language).language,
          searchText: `${it.title} ${it.domain}`,
        })
        .onConflictDoNothing()
        .returning({ id: articles.id });
      if (rows.length) inserted++;
      else skipped++;
    }
    await db.update(ingestionJobs).set({ status: "success", finishedAt: new Date(), fetched: items.length, inserted, skipped }).where(eq(ingestionJobs.id, job.id));
    await addUsage("articles_ingested", inserted);
    return { fetched: items.length, inserted, skipped };
  } catch (e) {
    const msg = (e instanceof Error ? e.message : "GDELT error").slice(0, 300);
    await db.update(ingestionJobs).set({ status: "failed", finishedAt: new Date(), errors: 1, message: msg }).where(eq(ingestionJobs.id, job.id));
    await addUsage("failed_requests");
    throw e;
  }
}

export async function runCollection(opts: { trigger: "cron" | "manual" | "startup"; sourceId?: number; includeGdelt?: boolean } ): Promise<CollectionSummary> {
  if (running) return { jobs: 0, fetched: 0, inserted: 0, skipped: 0, errors: 0, note: "A collection run is already in progress" };
  running = true;
  const summary: CollectionSummary = { jobs: 0, fetched: 0, inserted: 0, skipped: 0, errors: 0 };
  try {
    const settings = await getSettings();
    const now = new Date();
    const due = await db
      .select()
      .from(sources)
      .where(
        and(
          eq(sources.enabled, true),
          ne(sources.type, "gdelt"),
          opts.sourceId ? eq(sources.id, opts.sourceId) : or(isNull(sources.nextRetryAt), lte(sources.nextRetryAt, now)),
        ),
      );
    const queue = [...due];
    const worker = async () => {
      for (let s = queue.shift(); s; s = queue.shift()) {
        summary.jobs++;
        try {
          const r = await collectSource(s, opts.trigger, settings.max_items_per_feed);
          summary.fetched += r.fetched;
          summary.inserted += r.inserted;
          summary.skipped += r.skipped;
        } catch {
          summary.errors++;
        }
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (!opts.sourceId && opts.includeGdelt !== false) {
      try {
        const g = await collectGdelt(opts.trigger);
        if (g) {
          summary.jobs++;
          summary.fetched += g.fetched;
          summary.inserted += g.inserted;
          summary.skipped += g.skipped;
        }
      } catch {
        summary.jobs++;
        summary.errors++;
      }
    }
    await setRaw("last_collection_at", new Date().toISOString());
    return summary;
  } finally {
    running = false;
  }
}

/** Admin "Test feed": fetch and parse without storing anything. */
export async function testFeed(url: string): Promise<{ ok: boolean; message: string; sample?: { title: string; url: string; date: string | null }[] }> {
  const v = validateExternalUrl(url);
  if (!v.ok) return { ok: false, message: v.reason };
  try {
    const res = await safeFetch(url);
    const feed = parseFeed(res.text, { maxItems: 5, baseUrl: res.finalUrl });
    await addUsage("source_requests");
    return {
      ok: feed.items.length > 0,
      message: `${feed.format.toUpperCase()} feed "${feed.title ?? "untitled"}" – ${feed.items.length} valid items in sample, ${feed.skipped} skipped`,
      sample: feed.items.map((i) => ({ title: i.title, url: i.url, date: i.publishedAt?.toISOString() ?? null })),
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Fetch failed" };
  }
}

