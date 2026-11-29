/** Read-side queries for the public site. All SQL is parameterised through Drizzle. */
import { cache } from "react";
import { aliasedTable, and, asc, desc, eq, gte, inArray, lte, ne, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/db";
import { articleCategories, articleTopics, articleTranslations, articles, categories, eventArticles, events, sources, topics } from "@/db/schema";
import { countryName } from "@/config/geo";

export interface Card {
  id: number;
  slug: string;
  title: string;
  summary: string | null;
  summaryMethod: string | null;
  language: string; // original language
  translated: boolean; // title/summary shown are a stored translation
  publishedAt: Date;
  country: string | null;
  region: string | null;
  sensitive: boolean;
  source: { id: number; name: string; reliability: string; type: string };
  category: { slug: string; name: string } | null;
  publisherCount: number;
  eventId: number | null;
}

export interface ListOpts {
  locale: string;
  limit?: number;
  page?: number;
  categoryId?: number; // parent or sub: matches the category itself and its children
  country?: string;
  region?: string;
  onlyLocale?: boolean;
  grouped?: boolean; // one representative article per event
  sinceHours?: number;
  minPublishers?: number;
  order?: "latest" | "coverage";
  excludeIds?: number[];
  categoryIds?: number[]; // any of these primary parents
  q?: string;
  language?: string;
  from?: Date;
  to?: Date;
  sort?: "latest" | "relevant" | "coverage";
}

const tr = aliasedTable(articleTranslations, "tr");

const localizedName = (names: Record<string, string>, locale: string) => names[locale] || names.en || Object.values(names)[0] || "";

export const getCategoryTree = cache(async (locale: string) => {
  const rows = await db.select().from(categories).where(eq(categories.enabled, true)).orderBy(asc(categories.sortOrder), asc(categories.id));
  const parents = rows.filter((r) => r.parentId === null);
  return parents.map((p) => ({
    id: p.id,
    slug: p.slug,
    name: localizedName(p.names, locale),
    children: rows.filter((c) => c.parentId === p.id).map((c) => ({ id: c.id, slug: c.slug, name: localizedName(c.names, locale), parentId: p.id })),
  }));
});

export async function resolveCategory(slug: string, sub: string | undefined, locale: string) {
  const tree = await getCategoryTree(locale);
  const parent = tree.find((p) => p.slug === slug);
  if (!parent) return null;
  if (!sub) return { parent, sub: null };
  const child = parent.children.find((c) => c.slug === sub);
  return child ? { parent, sub: child } : null;
}

function conditions(o: ListOpts): SQL[] {
  const c: SQL[] = [eq(articles.status, "published")];
  if (o.categoryId) {
    c.push(sql`exists (select 1 from ${articleCategories} x join ${categories} cc on cc.id = x.category_id where x.article_id = ${articles.id} and (cc.id = ${o.categoryId} or cc.parent_id = ${o.categoryId}))`);
  }
  if (o.categoryIds?.length) {
    c.push(sql`exists (select 1 from ${articleCategories} x where x.article_id = ${articles.id} and x.is_primary and x.category_id in (${sql.join(o.categoryIds.map((i) => sql`${i}`), sql`, `)}))`);
  }
  if (o.country) c.push(sql`(${articles.country} = ${o.country} or ${articles.entities} -> 'countries' @> ${JSON.stringify([o.country])}::jsonb)`);
  if (o.region) c.push(eq(articles.region, o.region));
  if (o.onlyLocale) c.push(or(eq(articles.language, o.locale), sql`${tr.id} is not null`)!);
  if (o.language) c.push(or(eq(articles.language, o.language), sql`exists (select 1 from ${articleTranslations} y where y.article_id = ${articles.id} and y.language = ${o.language} and y.status in ('done','reviewed'))`)!);
  if (o.sinceHours) c.push(gte(articles.publishedAt, new Date(Date.now() - o.sinceHours * 3600 * 1000)));
  if (o.minPublishers) c.push(sql`${events.publisherCount} >= ${o.minPublishers}`);
  if (o.excludeIds?.length) c.push(sql`${articles.id} not in (${sql.join(o.excludeIds.map((i) => sql`${i}`), sql`, `)})`);
  if (o.from) c.push(gte(articles.publishedAt, o.from));
  if (o.to) c.push(lte(articles.publishedAt, o.to));
  if (o.grouped) {
    c.push(sql`(${eventArticles.eventId} is null or ${articles.id} = (select a2.id from ${eventArticles} e2 join ${articles} a2 on a2.id = e2.article_id where e2.event_id = ${eventArticles.eventId} and a2.status = 'published' order by a2.published_at desc, a2.id desc limit 1))`);
  }
  if (o.q && o.q.trim()) {
    const q = o.q.trim().slice(0, 200);
    const like = `%${q.replace(/[\\%_]/g, (m) => "\\" + m)}%`;
    c.push(sql`(to_tsvector('simple', ${articles.searchText}) @@ websearch_to_tsquery('simple', ${q}) or ${articles.searchText} ilike ${like})`);
  }
  return c;
}

export async function listArticles(o: ListOpts): Promise<{ items: Card[]; hasNext: boolean }> {
  const limit = o.limit ?? 12;
  const offset = ((o.page ?? 1) - 1) * limit;
  const order: SQL[] =
    o.sort === "relevant" && o.q
      ? [sql`ts_rank(to_tsvector('simple', ${articles.searchText}), websearch_to_tsquery('simple', ${o.q.slice(0, 200)})) desc`, desc(articles.publishedAt)]
      : o.order === "coverage" || o.sort === "coverage"
        ? [sql`coalesce(${events.publisherCount}, 1) desc`, desc(articles.publishedAt)]
        : [desc(articles.publishedAt), desc(articles.id)];
  const rows = await db
    .select({
      id: articles.id,
      slug: articles.slug,
      title: articles.title,
      summary: articles.summary,
      summaryMethod: articles.summaryMethod,
      language: articles.language,
      publishedAt: articles.publishedAt,
      country: articles.country,
      region: articles.region,
      sensitive: articles.sensitive,
      sourceId: sources.id,
      sourceName: sources.name,
      reliability: sources.reliability,
      sourceType: sources.type,
      trTitle: tr.title,
      trSummary: tr.summary,
      catSlug: categories.slug,
      catNames: categories.names,
      publisherCount: events.publisherCount,
      eventId: events.id,
    })
    .from(articles)
    .innerJoin(sources, eq(sources.id, articles.sourceId))
    .leftJoin(tr, and(eq(tr.articleId, articles.id), eq(tr.language, o.locale), inArray(tr.status, ["done", "reviewed"])))
    .leftJoin(articleCategories, and(eq(articleCategories.articleId, articles.id), eq(articleCategories.isPrimary, true)))
    .leftJoin(categories, eq(categories.id, articleCategories.categoryId))
    .leftJoin(eventArticles, eq(eventArticles.articleId, articles.id))
    .leftJoin(events, eq(events.id, eventArticles.eventId))
    .where(and(...conditions(o)))
    .orderBy(...order)
    .limit(limit + 1)
    .offset(offset);
  const items: Card[] = rows.slice(0, limit).map((r) => {
    const useTr = Boolean(r.trTitle) && r.language !== o.locale;
    return {
      id: r.id,
      slug: r.slug,
      title: useTr ? r.trTitle! : r.title,
      summary: useTr ? (r.trSummary ?? null) : r.summary,
      summaryMethod: r.summaryMethod,
      language: r.language,
      translated: useTr,
      publishedAt: r.publishedAt,
      country: r.country,
      region: r.region,
      sensitive: r.sensitive,
      source: { id: r.sourceId, name: r.sourceName, reliability: r.reliability, type: r.sourceType },
      category: r.catSlug ? { slug: r.catSlug, name: localizedName(r.catNames!, o.locale) } : null,
      publisherCount: r.publisherCount ?? 1,
      eventId: r.eventId,
    };
  });
  return { items, hasNext: rows.length > limit };
}

/* ------------------------------------------------------------------- trends */
export async function getTrending(locale: string, limit = 8) {
  const rows = await db.select().from(topics).where(sql`${topics.trendScore} > 0`).orderBy(desc(topics.trendScore)).limit(limit);
  const out = [];
  for (const t of rows) {
    const rel = await db
      .select({ id: articles.id, slug: articles.slug, title: articles.title, language: articles.language, trTitle: tr.title, source: sources.name, publishedAt: articles.publishedAt })
      .from(articleTopics)
      .innerJoin(articles, and(eq(articles.id, articleTopics.articleId), eq(articles.status, "published")))
      .innerJoin(sources, eq(sources.id, articles.sourceId))
      .leftJoin(tr, and(eq(tr.articleId, articles.id), eq(tr.language, locale), inArray(tr.status, ["done", "reviewed"])))
      .where(eq(articleTopics.topicId, t.id))
      .orderBy(desc(articles.publishedAt))
      .limit(3);
    const catNames = t.categoryId ? (await db.select({ names: categories.names, slug: categories.slug, parentId: categories.parentId }).from(categories).where(eq(categories.id, t.categoryId)).limit(1))[0] : null;
    out.push({
      id: t.id,
      slug: t.slug,
      name: t.type === "country" ? countryName(t.slug.replace("country-", "").toUpperCase(), locale) : t.name,
      type: t.type,
      category: catNames ? localizedName(catNames.names, locale) : null,
      publishers: t.publisherCount,
      reports: t.articleCount,
      firstSeenAt: t.firstSeenAt,
      lastSeenAt: t.lastSeenAt,
      score: t.trendScore,
      related: rel.map((r) => ({ id: r.id, slug: r.slug, title: r.trTitle && r.language !== locale ? r.trTitle : r.title, source: r.source })),
    });
  }
  return out;
}

export async function getCountryCounts(limit = 30) {
  const rows = await db
    .select({ country: articles.country, n: sql<number>`count(*)::int` })
    .from(articles)
    .where(and(eq(articles.status, "published"), sql`${articles.country} is not null`))
    .groupBy(articles.country)
    .orderBy(desc(sql`count(*)`))
    .limit(limit);
  return rows.map((r) => ({ code: r.country!, n: r.n }));
}

/* ------------------------------------------------------------ article page */
export async function getArticleDetail(slug: string, locale: string) {
  const [row] = await db
    .select({ a: articles, s: sources })
    .from(articles)
    .innerJoin(sources, eq(sources.id, articles.sourceId))
    .where(and(eq(articles.slug, slug), eq(articles.status, "published")))
    .limit(1);
  if (!row) return null;
  const { a, s } = row;
  const [translations, cats, tps, link] = await Promise.all([
    db.select().from(articleTranslations).where(and(eq(articleTranslations.articleId, a.id), inArray(articleTranslations.status, ["done", "reviewed"]))),
    db
      .select({ id: categories.id, slug: categories.slug, names: categories.names, parentId: categories.parentId, isPrimary: articleCategories.isPrimary })
      .from(articleCategories)
      .innerJoin(categories, eq(categories.id, articleCategories.categoryId))
      .where(eq(articleCategories.articleId, a.id)),
    db.select({ slug: topics.slug, name: topics.name, type: topics.type }).from(articleTopics).innerJoin(topics, eq(topics.id, articleTopics.topicId)).where(eq(articleTopics.articleId, a.id)),
    db.select({ eventId: eventArticles.eventId }).from(eventArticles).where(eq(eventArticles.articleId, a.id)).limit(1),
  ]);
  const parents = cats.filter((c) => !c.parentId);
  const primaryParent = parents.find((c) => c.isPrimary) ?? parents[0] ?? null;
  const child = cats.find((c) => c.parentId && c.parentId === primaryParent?.id) ?? null;

  let event = null as null | { id: number; overview: string | null; firstSeenAt: Date; lastUpdatedAt: Date; publisherCount: number; articleCount: number };
  let coverage: { id: number; slug: string; title: string; language: string; trTitle: string | null; publishedAt: Date; sourceName: string; reliability: string; url: string }[] = [];
  if (link[0]) {
    const [ev] = await db.select().from(events).where(eq(events.id, link[0].eventId)).limit(1);
    event = ev ?? null;
    coverage = await db
      .select({ id: articles.id, slug: articles.slug, title: articles.title, language: articles.language, trTitle: tr.title, publishedAt: articles.publishedAt, sourceName: sources.name, reliability: sources.reliability, url: articles.url })
      .from(eventArticles)
      .innerJoin(articles, and(eq(articles.id, eventArticles.articleId), eq(articles.status, "published")))
      .innerJoin(sources, eq(sources.id, articles.sourceId))
      .leftJoin(tr, and(eq(tr.articleId, articles.id), eq(tr.language, locale), inArray(tr.status, ["done", "reviewed"])))
      .where(and(eq(eventArticles.eventId, link[0].eventId), ne(articles.id, a.id)))
      .orderBy(desc(articles.publishedAt))
      .limit(30);
  }
  const related = primaryParent
    ? (await listArticles({ locale, limit: 5, categoryId: primaryParent.id, grouped: true, excludeIds: [a.id, ...coverage.map((c) => c.id)], sinceHours: 24 * 7 })).items
    : [];
  return {
    article: a,
    source: s,
    translations,
    category: primaryParent ? { slug: primaryParent.slug, name: localizedName(primaryParent.names, locale) } : null,
    subcategory: child && primaryParent ? { slug: child.slug, parentSlug: primaryParent.slug, name: localizedName(child.names, locale) } : null,
    topics: tps,
    event,
    coverage,
    related,
  };
}

export async function sitemapEntries(limit = 2000) {
  return db.select({ slug: articles.slug, publishedAt: articles.publishedAt, processedAt: articles.processedAt }).from(articles).where(eq(articles.status, "published")).orderBy(desc(articles.publishedAt)).limit(limit);
}
