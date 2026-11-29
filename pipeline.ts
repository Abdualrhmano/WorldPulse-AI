/**
 * Processing pipeline orchestrator. For each collected article:
 *  1 language check -> 2 classification + entities (heuristic, optionally refined by Workers AI)
 *  -> 3 duplicate detection -> 4 summarisation (AI with fact check, else extractive)
 *  -> 5 story clustering -> 6 topics -> 7 quality validation / publication decision
 *  -> 8 translation queueing.
 * Every step is deterministic and idempotent; failures are recorded on the article and in `processing_jobs`,
 * and an article is retried up to 3 times before being marked `failed` (admin can retry later).
 */
import { and, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import {
  articleCategories,
  articleTopics,
  articleTranslations,
  articles,
  categories,
  eventArticles,
  events,
  processingJobs,
  sources,
  topics,
} from "@/db/schema";
import { LOCALES } from "@/config/app";
import { classify, extractEntities, primaryGeo, type CategoryDef, type Entities } from "@/modules/classification/classify";
import { detectLanguage } from "@/modules/classification/language";
import { compareForDuplicate } from "@/modules/deduplication/similarity";
import { clusterScore, clusterTokens, entityKeys, mergeKeywords } from "@/modules/clustering/similarity";
import { summarizeExtractive } from "@/modules/summarization/extractive";
import { checkSummaryFacts } from "@/modules/summarization/verify";
import { validateForPublication } from "@/modules/publishing/validate";
import { AiUnavailableError, aiChat } from "@/modules/ai/workers-ai";
import { addUsage, aiStatus } from "./usage";
import { getSettings, type Settings } from "./settings";
import { countryName } from "@/config/geo";
import { slugify, tokenize } from "@/utils/text";

let catCache: { at: number; list: (CategoryDef & { parentSlug: string | null })[] } | null = null;

export async function loadCategoryDefs() {
  if (catCache && Date.now() - catCache.at < 30000) return catCache.list;
  const rows = await db.select().from(categories).where(eq(categories.enabled, true));
  const byId = new Map(rows.map((r) => [r.id, r]));
  const list = rows.map((r) => ({
    id: r.id,
    slug: r.slug,
    parentId: r.parentId,
    keywords: r.keywords,
    sensitive: r.sensitive,
    parentSlug: r.parentId ? (byId.get(r.parentId)?.slug ?? null) : null,
  }));
  catCache = { at: Date.now(), list };
  return list;
}
export const clearCategoryCache = () => {
  catCache = null;
};

/* --------------------------------------------------------------- AI refine */
interface AiResult {
  summary: string | null;
  category: string | null;
  subcategory: string | null;
}

const SYSTEM_PROMPT =
  "You are a neutral news-desk assistant. You receive ONE headline and an optional publisher excerpt. " +
  "Rules: use ONLY information present in the input; never add facts, numbers, names, dates or quotations that are not in the input; " +
  "attribute claims (\"according to\", \"reportedly\", \"says\") and keep any uncertainty; neutral journalistic tone; do not copy the excerpt verbatim. " +
  "Reply with ONLY a JSON object, no commentary.";

async function aiRefine(title: string, excerpt: string, language: string, defs: (CategoryDef & { parentSlug: string | null })[]): Promise<AiResult | null> {
  const parents = defs.filter((d) => !d.parentId);
  const tree = parents.map((p) => `${p.slug}: ${defs.filter((d) => d.parentId === p.id).map((c) => c.slug).join(", ")}`).join("\n");
  const user =
    `Categories (parent: subcategories):\n${tree}\n\nHeadline: ${title}\nExcerpt: ${excerpt}\n\n` +
    `Return JSON {"summary": "<one or two sentences in language code '${language}', max 300 characters>", "category": "<parent slug>", "subcategory": "<subcategory slug or null>"}`;
  const raw = await aiChat(SYSTEM_PROMPT, user, 300);
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    return {
      summary: typeof j.summary === "string" ? j.summary.trim() : null,
      category: typeof j.category === "string" ? j.category : null,
      subcategory: typeof j.subcategory === "string" ? j.subcategory : null,
    };
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------- recent index */
interface RecentItem {
  id: number;
  title: string;
  titleNorm: string;
  publishedAt: Date;
  sourceId: number;
  tokens: Set<string>;
}

async function loadRecent(windowHours: number): Promise<RecentItem[]> {
  const since = new Date(Date.now() - windowHours * 3600 * 1000);
  const rows = await db
    .select({ id: articles.id, title: articles.title, titleNorm: articles.titleNorm, publishedAt: articles.publishedAt, sourceId: articles.sourceId })
    .from(articles)
    .where(and(gte(articles.publishedAt, since), inArray(articles.status, ["published", "pending_review", "unpublished", "rejected"])))
    .orderBy(desc(articles.publishedAt))
    .limit(2500);
  return rows.map((r) => ({ ...r, tokens: new Set(tokenize(r.titleNorm)) }));
}

/* ------------------------------------------------------------ main entry */
export interface ProcessReport {
  processed: number;
  published: number;
  review: number;
  duplicates: number;
  failed: number;
  aiUsed: number;
  note?: string;
}

async function processOne(articleId: number, settings: Settings, recent: RecentItem[], defs: Awaited<ReturnType<typeof loadCategoryDefs>>, report: ProcessReport) {
  const [row] = await db.select({ a: articles, s: sources }).from(articles).innerJoin(sources, eq(articles.sourceId, sources.id)).where(eq(articles.id, articleId)).limit(1);
  if (!row) return;
  const { a, s } = row;

  /* 1. language */
  const lang = detectLanguage(`${a.title}. ${a.excerpt ?? ""}`, s.language);
  const language = lang.confidence >= 0.5 ? lang.language : a.language || s.language;

  /* 2. classification + entities (heuristic baseline) */
  const sourceCatSlug = s.category;
  const cls = classify({ title: a.title, excerpt: a.excerpt, sourceCategorySlug: sourceCatSlug }, defs);
  const entities: Entities = extractEntities(a.title, a.excerpt);
  const geo = primaryGeo(entities, s.region);
  let assignments = cls.assignments;
  let confidence = cls.confidence;
  let sensitive = cls.sensitive;

  /* 3. duplicate detection */
  const tokens = new Set(tokenize(a.titleNorm));
  let duplicateOf: number | null = null;
  for (const r of recent) {
    if (r.id === a.id) continue;
    const share = [...tokens].filter((t) => r.tokens.has(t)).length;
    if (share < 2 && r.titleNorm !== a.titleNorm) continue; // cheap pre-filter
    const v = compareForDuplicate({ title: a.title, titleNorm: a.titleNorm, publishedAt: a.publishedAt, sourceId: a.sourceId }, r);
    if (v.duplicate) {
      duplicateOf = r.id;
      break;
    }
  }
  if (duplicateOf) {
    await db.update(articles).set({ status: "duplicate", duplicateOfId: duplicateOf, processedAt: new Date(), language, lastError: null, qualityIssues: ["duplicate"] }).where(eq(articles.id, a.id));
    report.duplicates++;
    return;
  }

  /* 4. summarisation (+ optional AI classification refinement) */
  let summary: string | null = null;
  let summaryMethod: "ai" | "extractive" | "none" = "none";
  const source = `${a.title}. ${a.excerpt ?? ""}`;
  if (a.excerpt && a.excerpt.length >= 40 && (await aiStatus()).available) {
    try {
      const ai = await aiRefine(a.title, a.excerpt, language, defs);
      report.aiUsed++;
      if (ai?.summary) {
        const facts = checkSummaryFacts(ai.summary, source);
        if (facts.ok) {
          summary = ai.summary;
          summaryMethod = "ai";
        }
      }
      const parent = defs.find((d) => !d.parentId && d.slug === ai?.category);
      if (parent) {
        const child = defs.find((d) => d.parentId === parent.id && d.slug === ai?.subcategory);
        const agrees = cls.primaryParentId === parent.id;
        confidence = Math.max(confidence, agrees ? 0.75 : 0.5);
        const others = assignments.filter((x) => x.categoryId !== parent.id && x.categoryId !== child?.id).map((x) => ({ ...x, isPrimary: false }));
        assignments = [{ categoryId: parent.id, confidence, isPrimary: true }, ...(child ? [{ categoryId: child.id, confidence: Math.min(confidence, 0.7), isPrimary: false }] : []), ...others];
        sensitive = sensitive || parent.sensitive || Boolean(child?.sensitive);
      }
    } catch (e) {
      if (!(e instanceof AiUnavailableError)) throw e;
    }
  }
  if (!summary) {
    const ex = a.excerpt ? summarizeExtractive(a.title, a.excerpt) : null;
    if (ex) {
      summary = ex;
      summaryMethod = "extractive";
    }
  }

  /* 5. clustering */
  const settingsWindow = settings.cluster_window_hours;
  const evRows = await db
    .select()
    .from(events)
    .where(gte(events.lastUpdatedAt, new Date(a.publishedAt.getTime() - settingsWindow * 3600 * 1000)))
    .orderBy(desc(events.lastUpdatedAt))
    .limit(600);
  const aTokens = clusterTokens(a.title);
  const aKeys = entityKeys(entities);
  let best: { id: number; score: number; ev: typeof events.$inferSelect } | null = null;
  for (const ev of evRows) {
    const sc = clusterScore({ tokens: aTokens, entityKeys: aKeys, publishedAt: a.publishedAt, country: geo.country }, { keywords: ev.keywords, entityKeys: ev.entityKeys, lastUpdatedAt: ev.lastUpdatedAt, firstSeenAt: ev.firstSeenAt }, settingsWindow);
    if (sc > 0 && (!best || sc > best.score)) best = { id: ev.id, score: sc, ev };
  }
  let eventId: number;
  const primaryCatId = assignments.find((x) => x.isPrimary)?.categoryId ?? null;
  const existingLink = await db.select({ eventId: eventArticles.eventId }).from(eventArticles).where(eq(eventArticles.articleId, a.id)).limit(1);
  if (existingLink[0]) {
    eventId = existingLink[0].eventId;
  } else if (best) {
    eventId = best.id;
    await db.insert(eventArticles).values({ eventId, articleId: a.id, similarity: best.score }).onConflictDoNothing();
    await db
      .update(events)
      .set({
        keywords: mergeKeywords(best.ev.keywords, aTokens),
        entityKeys: [...new Set([...best.ev.entityKeys, ...aKeys])].slice(0, 30),
        lastUpdatedAt: a.publishedAt > best.ev.lastUpdatedAt ? a.publishedAt : best.ev.lastUpdatedAt,
        firstSeenAt: a.publishedAt < best.ev.firstSeenAt ? a.publishedAt : best.ev.firstSeenAt,
      })
      .where(eq(events.id, eventId));
  } else {
    const [ev] = await db
      .insert(events)
      .values({ title: a.title, titleLanguage: language, overview: summary, keywords: aTokens, entityKeys: aKeys, primaryCategoryId: primaryCatId, firstSeenAt: a.publishedAt, lastUpdatedAt: a.publishedAt })
      .returning({ id: events.id });
    eventId = ev.id;
    await db.insert(eventArticles).values({ eventId, articleId: a.id, similarity: 1 });
  }
  const [stat] = await db
    .select({ n: sql<number>`count(*)::int`, p: sql<number>`count(distinct ${articles.sourceId})::int` })
    .from(eventArticles)
    .innerJoin(articles, eq(articles.id, eventArticles.articleId))
    .where(eq(eventArticles.eventId, eventId));
  await db.update(events).set({ articleCount: stat.n, publisherCount: stat.p }).where(eq(events.id, eventId));

  /* 6. topics */
  const topicDefs: { slug: string; name: string; type: string }[] = [
    ...entities.organizations.map((o) => ({ slug: `org-${slugify(o, 40)}`, name: o, type: "organization" })),
    ...entities.technologies.filter((t) => t.length > 2).map((t) => ({ slug: `tech-${slugify(t, 40)}`, name: t, type: "technology" })),
    ...entities.countries.slice(0, 2).map((c) => ({ slug: `country-${c.toLowerCase()}`, name: countryName(c, "en"), type: "country" })),
  ].filter((t) => /^[a-z]+-[a-z0-9-]+$/.test(t.slug));
  for (const t of topicDefs) {
    const [tp] = await db
      .insert(topics)
      .values({ slug: t.slug, name: t.name, type: t.type, categoryId: primaryCatId, firstSeenAt: a.publishedAt, lastSeenAt: a.publishedAt })
      .onConflictDoUpdate({ target: topics.slug, set: { lastSeenAt: sql`greatest(${topics.lastSeenAt}, ${a.publishedAt.toISOString()}::timestamptz)` } })
      .returning({ id: topics.id });
    await db.insert(articleTopics).values({ articleId: a.id, topicId: tp.id }).onConflictDoNothing();
  }

  /* 7. validation + publication decision */
  const issuesIn = a.qualityIssues.filter((x) => x !== "duplicate");
  const dateDefaulted = issuesIn.includes("missing_date") || issuesIn.includes("invalid_date");
  const verdict = validateForPublication(
    {
      title: a.title,
      url: a.url,
      hasExcerpt: Boolean(a.excerpt && a.excerpt.length >= 40),
      dateDefaulted,
      classificationConfidence: confidence,
      sourceReliability: s.reliability,
      sensitive,
      duplicate: false,
      corroboratingPublishers: Math.max(0, stat.p - 1),
      attribution: Boolean(s.name && a.url),
    },
    settings,
  );
  const status = a.manuallyEdited && (a.status === "published" || a.status === "unpublished" || a.status === "rejected") ? a.status : verdict.decision;

  await db.transaction(async (tx) => {
    await tx.delete(articleCategories).where(eq(articleCategories.articleId, a.id));
    if (assignments.length) {
      await tx.insert(articleCategories).values(assignments.map((x) => ({ articleId: a.id, categoryId: x.categoryId, confidence: x.confidence, isPrimary: x.isPrimary }))).onConflictDoNothing();
    }
    await tx
      .update(articles)
      .set({
        status,
        language,
        country: geo.country ?? a.country,
        region: geo.region ?? (s.region !== "global" ? s.region : null),
        summary: a.manuallyEdited && a.summary ? a.summary : summary,
        summaryMethod: a.manuallyEdited && a.summary ? "none" : summaryMethod,
        classificationConfidence: confidence,
        qualityScore: verdict.score,
        qualityIssues: verdict.issues,
        entities,
        sensitive,
        processedAt: new Date(),
        publishedOnSiteAt: status === "published" ? (a.publishedOnSiteAt ?? new Date()) : a.publishedOnSiteAt,
        lastError: null,
        searchText: [a.title, a.excerpt, summary, s.name, entities.countries.map((c) => countryName(c, "en")).join(" "), entities.organizations.join(" "), entities.people.join(" ")].filter(Boolean).join(" "),
      })
      .where(eq(articles.id, a.id));
    // Translation queue: one row per supported language that differs from the original.
    for (const l of LOCALES) {
      if (l === language) continue;
      await tx.insert(articleTranslations).values({ articleId: a.id, language: l, status: "pending" }).onConflictDoNothing();
    }
  });
  recent.push({ id: a.id, title: a.title, titleNorm: a.titleNorm, publishedAt: a.publishedAt, sourceId: a.sourceId, tokens });
  if (status === "published") report.published++;
  else report.review++;
}

export async function processArticles(opts: { limit?: number; ids?: number[] } = {}): Promise<ProcessReport> {
  const settings = await getSettings();
  const limit = opts.limit ?? settings.process_batch;
  const report: ProcessReport = { processed: 0, published: 0, review: 0, duplicates: 0, failed: 0, aiUsed: 0 };
  const queue = opts.ids
    ? await db.select({ id: articles.id }).from(articles).where(inArray(articles.id, opts.ids))
    : await db.select({ id: articles.id }).from(articles).where(eq(articles.status, "collected")).orderBy(articles.publishedAt).limit(limit);
  if (queue.length === 0) return report;
  const defs = await loadCategoryDefs();
  const recent = await loadRecent(settings.cluster_window_hours);
  for (const { id } of queue) {
    const t0 = Date.now();
    const [job] = await db.insert(processingJobs).values({ articleId: id, kind: "process", status: "running", attempts: 1 }).returning({ id: processingJobs.id });
    try {
      await processOne(id, settings, recent, defs, report);
      report.processed++;
      await db.update(processingJobs).set({ status: "done", durationMs: Date.now() - t0, finishedAt: new Date() }).where(eq(processingJobs.id, job.id));
    } catch (e) {
      report.failed++;
      const msg = (e instanceof Error ? e.message : "error").slice(0, 300);
      const [cur] = await db.select({ attempts: articles.attempts }).from(articles).where(eq(articles.id, id));
      const attempts = (cur?.attempts ?? 0) + 1;
      await db.update(articles).set({ attempts, lastError: msg, status: attempts >= 3 ? "failed" : "collected" }).where(eq(articles.id, id));
      await db.update(processingJobs).set({ status: "failed", lastError: msg, durationMs: Date.now() - t0, finishedAt: new Date() }).where(eq(processingJobs.id, job.id));
    }
    await addUsage("processing_ms", Date.now() - t0);
  }
  return report;
}

/** Reset an article so the next processor run reclassifies, re-summarises and re-validates it. */
export async function requeueArticles(ids: number[], opts: { failedOnly?: boolean } = {}) {
  if (ids.length === 0) return;
  await db.delete(eventArticles).where(inArray(eventArticles.articleId, ids));
  await db
    .update(articles)
    .set({ status: "collected", attempts: 0, lastError: null, duplicateOfId: null, manuallyEdited: false })
    .where(opts.failedOnly ? and(inArray(articles.id, ids), eq(articles.status, "failed")) : inArray(articles.id, ids));
}

export async function requeueAllFailed(): Promise<number> {
  const rows = await db.select({ id: articles.id }).from(articles).where(eq(articles.status, "failed"));
  await requeueArticles(rows.map((r) => r.id));
  return rows.length;
}

