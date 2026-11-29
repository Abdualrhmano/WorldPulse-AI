/**
 * WorldPulse AI relational schema (PostgreSQL / Drizzle).
 *
 * The design is deliberately SQLite-compatible in spirit (no exotic types except
 * jsonb/tsvector search) so it can be ported to Cloudflare D1 – see README "Cloudflare mapping".
 */
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  serial,
  text,
  timestamp,
  uniqueIndex,
  bigint,
} from "drizzle-orm/pg-core";

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: "date" });

/* ------------------------------------------------------------------ sources */
export const sources = pgTable(
  "sources",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(), // stable identifier, e.g. "bbc-world"
    name: text("name").notNull(), // publisher name
    feedUrl: text("feed_url").notNull(),
    websiteUrl: text("website_url").notNull(),
    type: text("type").notNull().default("rss"), // rss | atom | gdelt (feed type is auto-detected; informational)
    region: text("region").notNull().default("global"), // africa|asia|europe|north-america|south-america|oceania|middle-east|global
    country: text("country"), // ISO 3166-1 alpha-2 of publisher HQ
    language: text("language").notNull().default("en"),
    category: text("category"), // category slug hint (used when classifier is uncertain)
    reliability: text("reliability").notNull().default("medium"), // high | medium | low
    allowExcerpts: boolean("allow_excerpts").notNull().default(true), // false => store headline + link only
    enabled: boolean("enabled").notNull().default(true),
    lastSuccessAt: ts("last_success_at"),
    lastCheckedAt: ts("last_checked_at"),
    lastError: text("last_error"),
    consecutiveFailures: integer("consecutive_failures").notNull().default(0),
    nextRetryAt: ts("next_retry_at"), // exponential backoff gate
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("sources_key_uq").on(t.key), uniqueIndex("sources_feed_uq").on(t.feedUrl)],
);

/* --------------------------------------------------------------- categories */
export const categories = pgTable(
  "categories",
  {
    id: serial("id").primaryKey(),
    parentId: integer("parent_id").references((): AnyPgColumn => categories.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    names: jsonb("names").$type<Record<string, string>>().notNull(), // {en, ar, fr, ...}
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]), // multilingual classifier vocabulary
    sensitive: boolean("sensitive").notNull().default(false), // forces editorial review
    enabled: boolean("enabled").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (t) => [
    uniqueIndex("categories_parent_slug_uq").on(t.parentId, t.slug),
    uniqueIndex("categories_root_slug_uq").on(t.slug).where(sql`parent_id is null`),
    index("categories_parent_idx").on(t.parentId),
  ],
);

/* ----------------------------------------------------------------- articles */
export const articles = pgTable(
  "articles",
  {
    id: serial("id").primaryKey(),
    sourceId: integer("source_id")
      .notNull()
      .references(() => sources.id, { onDelete: "cascade" }),
    slug: text("slug").notNull(),
    guid: text("guid"),
    url: text("url").notNull(),
    canonicalUrl: text("canonical_url").notNull(),
    title: text("title").notNull(), // ORIGINAL headline – never rewritten
    titleNorm: text("title_norm").notNull(),
    excerpt: text("excerpt"), // publisher-provided description (truncated)
    publishedAt: ts("published_at").notNull(), // UTC
    collectedAt: ts("collected_at").notNull().defaultNow(),
    language: text("language").notNull().default("en"),
    country: text("country"), // primary country ISO code (detected)
    region: text("region"), // continent / region slug
    status: text("status").notNull().default("collected"),
    // collected | pending_review | published | rejected | duplicate | failed | unpublished
    duplicateOfId: integer("duplicate_of_id"),
    summary: text("summary"), // independent summary in original language
    summaryMethod: text("summary_method"), // ai | extractive | none
    classificationConfidence: real("classification_confidence"),
    qualityScore: real("quality_score"),
    qualityIssues: jsonb("quality_issues").$type<string[]>().notNull().default([]),
    entities: jsonb("entities")
      .$type<{ countries: string[]; organizations: string[]; people: string[]; technologies: string[]; industries: string[] }>()
      .notNull()
      .default({ countries: [], organizations: [], people: [], technologies: [], industries: [] }),
    sensitive: boolean("sensitive").notNull().default(false),
    manuallyEdited: boolean("manually_edited").notNull().default(false),
    searchText: text("search_text").notNull().default(""),
    views: integer("views").notNull().default(0),
    processedAt: ts("processed_at"),
    publishedOnSiteAt: ts("published_on_site_at"),
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
  },
  (t) => [
    uniqueIndex("articles_slug_uq").on(t.slug),
    uniqueIndex("articles_canonical_uq").on(t.canonicalUrl),
    index("articles_status_pub_idx").on(t.status, t.publishedAt),
    index("articles_source_idx").on(t.sourceId),
    index("articles_titlenorm_idx").on(t.titleNorm),
    index("articles_country_idx").on(t.country),
    index("articles_search_idx").using("gin", sql`to_tsvector('simple', ${t.searchText})`),
  ],
);

/* ------------------------------------------------------------- translations */
export const articleTranslations = pgTable(
  "article_translations",
  {
    id: serial("id").primaryKey(),
    articleId: integer("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    language: text("language").notNull(),
    title: text("title"),
    summary: text("summary"),
    status: text("status").notNull().default("pending"), // pending | done | failed | reviewed
    method: text("method"), // ai | manual
    attempts: integer("attempts").notNull().default(0),
    lastError: text("last_error"),
    nextAttemptAt: ts("next_attempt_at"),
    updatedAt: ts("updated_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("article_translations_uq").on(t.articleId, t.language),
    index("article_translations_status_idx").on(t.status, t.nextAttemptAt),
  ],
);

export const articleCategories = pgTable(
  "article_categories",
  {
    articleId: integer("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    categoryId: integer("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
    confidence: real("confidence").notNull().default(0),
    isPrimary: boolean("is_primary").notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.articleId, t.categoryId] }), index("article_categories_cat_idx").on(t.categoryId)],
);

/* ------------------------------------------------------------------- events */
export const events = pgTable(
  "events",
  {
    id: serial("id").primaryKey(),
    title: text("title").notNull(), // headline of the first/lead article (original wording)
    titleLanguage: text("title_language").notNull().default("en"),
    overview: text("overview"), // shared overview, built from member summaries
    keywords: jsonb("keywords").$type<string[]>().notNull().default([]), // centroid tokens
    entityKeys: jsonb("entity_keys").$type<string[]>().notNull().default([]),
    primaryCategoryId: integer("primary_category_id").references(() => categories.id, { onDelete: "set null" }),
    firstSeenAt: ts("first_seen_at").notNull(),
    lastUpdatedAt: ts("last_updated_at").notNull(),
    articleCount: integer("article_count").notNull().default(1),
    publisherCount: integer("publisher_count").notNull().default(1),
  },
  (t) => [index("events_updated_idx").on(t.lastUpdatedAt)],
);

export const eventArticles = pgTable(
  "event_articles",
  {
    eventId: integer("event_id")
      .notNull()
      .references(() => events.id, { onDelete: "cascade" }),
    articleId: integer("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    similarity: real("similarity").notNull().default(1),
    addedAt: ts("added_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.articleId] }), uniqueIndex("event_articles_article_uq").on(t.articleId)],
);

/* ------------------------------------------------------------------- topics */
export const topics = pgTable(
  "topics",
  {
    id: serial("id").primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    type: text("type").notNull().default("topic"), // topic | organization | country | technology | person
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    firstSeenAt: ts("first_seen_at").notNull(),
    lastSeenAt: ts("last_seen_at").notNull(),
    articleCount: integer("article_count").notNull().default(0),
    publisherCount: integer("publisher_count").notNull().default(0),
    trendScore: real("trend_score").notNull().default(0),
    trendUpdatedAt: ts("trend_updated_at"),
  },
  (t) => [uniqueIndex("topics_slug_uq").on(t.slug), index("topics_trend_idx").on(t.trendScore)],
);

export const articleTopics = pgTable(
  "article_topics",
  {
    articleId: integer("article_id")
      .notNull()
      .references(() => articles.id, { onDelete: "cascade" }),
    topicId: integer("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.articleId, t.topicId] }), index("article_topics_topic_idx").on(t.topicId)],
);

/* --------------------------------------------------------------------- jobs */
export const ingestionJobs = pgTable(
  "ingestion_jobs",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(), // rss | gdelt | all
    sourceId: integer("source_id").references(() => sources.id, { onDelete: "set null" }),
    trigger: text("trigger").notNull().default("cron"), // cron | manual | startup
    status: text("status").notNull().default("running"), // running | success | partial | failed | skipped
    startedAt: ts("started_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
    fetched: integer("fetched").notNull().default(0),
    inserted: integer("inserted").notNull().default(0),
    skipped: integer("skipped").notNull().default(0),
    errors: integer("errors").notNull().default(0),
    message: text("message"),
  },
  (t) => [index("ingestion_jobs_started_idx").on(t.startedAt)],
);

export const processingJobs = pgTable(
  "processing_jobs",
  {
    id: serial("id").primaryKey(),
    articleId: integer("article_id").references(() => articles.id, { onDelete: "cascade" }),
    kind: text("kind").notNull(), // process | translate
    language: text("language"),
    status: text("status").notNull().default("queued"), // queued | running | done | failed | paused
    attempts: integer("attempts").notNull().default(0),
    nextRunAt: ts("next_run_at"),
    lastError: text("last_error"),
    durationMs: integer("duration_ms"),
    createdAt: ts("created_at").notNull().defaultNow(),
    finishedAt: ts("finished_at"),
  },
  (t) => [index("processing_jobs_status_idx").on(t.status, t.nextRunAt), index("processing_jobs_article_idx").on(t.articleId)],
);

/* ------------------------------------------------------------- admin/system */
export const adminUsers = pgTable(
  "admin_users",
  {
    id: serial("id").primaryKey(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(), // scrypt$N$salt$hash
    role: text("role").notNull().default("admin"),
    createdAt: ts("created_at").notNull().defaultNow(),
    lastLoginAt: ts("last_login_at"),
  },
  (t) => [uniqueIndex("admin_users_email_uq").on(t.email)],
);

export const systemSettings = pgTable("system_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
});

export const usageMetrics = pgTable(
  "usage_metrics",
  {
    id: serial("id").primaryKey(),
    day: date("day").notNull(), // UTC day
    metric: text("metric").notNull(), // ai_requests | ai_units | source_requests | failed_requests | processing_ms | db_ops
    value: bigint("value", { mode: "number" }).notNull().default(0),
  },
  (t) => [uniqueIndex("usage_metrics_day_metric_uq").on(t.day, t.metric)],
);
