"use server";
/**
 * Admin server actions. Every mutating action starts with requireAdmin() (signed-cookie session).
 * Next.js additionally verifies the Origin header of server-action POSTs (CSRF) and the session cookie is
 * SameSite=Strict. All inputs are validated here; feedback is returned via a `msg` query parameter.
 */
import { timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { db } from "@/db";
import { adminUsers, articleCategories, articleTranslations, articles, categories, sources } from "@/db/schema";
import { DEFAULT_SETTINGS, LOCALES, REGIONS, type SettingKey } from "@/config/app";
import { hashPassword, passwordProblems, verifyPassword } from "@/server/authentication/password";
import { clearSessionCookie, loginAllowed, loginFailed, loginSucceeded, requireAdmin, setSessionCookie } from "@/server/authentication/session";
import { clearCategoryCache, processArticles, requeueAllFailed, requeueArticles } from "@/server/services/pipeline";
import { runCycle } from "@/server/services/cycle";
import { runCollection, testFeed } from "@/modules/collection/collect";
import { runTranslations, retryTranslations } from "@/modules/translation/translate";
import { recomputeTrends } from "@/modules/trends/trends";
import { resumeAi } from "@/server/services/usage";
import { setSetting } from "@/server/services/settings";
import { normalizeTitle, slugify } from "@/utils/text";
import { validateExternalUrl } from "@/utils/url";

const base = "/en/admin";
const back = (path: string, msg: string): never => redirect(`${base}${path}${path.includes("?") ? "&" : "?"}msg=${encodeURIComponent(msg.slice(0, 300))}`);
const str = (f: FormData, k: string, max = 500) => String(f.get(k) ?? "").trim().slice(0, max);
const int = (f: FormData, k: string) => {
  const n = Number(f.get(k));
  return Number.isInteger(n) ? n : NaN;
};

/* ----------------------------------------------------------------- auth */
const DUMMY = "scrypt$16384$AAAAAAAAAAAAAAAAAAAAAA==$" + "A".repeat(86) + "==";

export async function loginAction(f: FormData) {
  const email = str(f, "email", 200).toLowerCase();
  const password = String(f.get("password") ?? "").slice(0, 200);
  const ip = ((await headers()).get("x-forwarded-for") ?? "local").split(",")[0].trim();
  const key = `${ip}|${email}`;
  if (!loginAllowed(key) || !loginAllowed(ip)) return redirect(`${base}/login?msg=${encodeURIComponent("Too many attempts. Try again in 15 minutes.")}`);
  const [u] = await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1);
  const ok = await verifyPassword(password, u?.passwordHash ?? DEMO_HASH());
  if (!u || !ok) {
    loginFailed(key);
    loginFailed(ip);
    return redirect(`${base}/login?msg=${encodeURIComponent("Invalid email or password")}`);
  }
  loginSucceeded(key);
  await db.update(adminUsers).set({ lastLoginAt: new Date() }).where(eq(adminUsers.id, u.id));
  await setSessionCookie(u.id);
  redirect(base);
}
const DEMO_HASH = () => DUMMY;

export async function setupAction(f: FormData) {
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(adminUsers);
  if (n > 0) return redirect(`${base}/login`);
  const required = process.env.ADMIN_SETUP_TOKEN;
  if (required) {
    const given = Buffer.from(String(f.get("token") ?? ""));
    const want = Buffer.from(required);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return redirect(`${base}/setup?msg=${encodeURIComponent("Invalid setup token")}`);
  }
  const email = str(f, "email", 200).toLowerCase();
  const pw = String(f.get("password") ?? "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return redirect(`${base}/setup?msg=${encodeURIComponent("Enter a valid email")}`);
  const problem = passwordProblems(pw);
  if (problem) return redirect(`${base}/setup?msg=${encodeURIComponent(problem)}`);
  if (pw !== String(f.get("confirm") ?? "")) return redirect(`${base}/setup?msg=${encodeURIComponent("Passwords do not match")}`);
  const [u] = await db.insert(adminUsers).values({ email, passwordHash: await hashPassword(pw) }).returning({ id: adminUsers.id });
  await setSessionCookie(u.id);
  redirect(base);
}

export async function logoutAction() {
  await clearSessionCookie();
  redirect(`${base}/login`);
}

/* ------------------------------------------------------------- articles */
export async function articleOpAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  const op = str(f, "op", 20);
  const ret = str(f, "return", 200);
  const safeRet = ret.startsWith("/articles") ? ret : "/articles";
  if (!Number.isInteger(id)) return back(safeRet, "Invalid article id");
  const now = new Date();
  switch (op) {
    case "publish":
    case "approve":
      await db.update(articles).set({ status: "published", manuallyEdited: true, publishedOnSiteAt: now, lastError: null }).where(eq(articles.id, id));
      break;
    case "reject":
      await db.update(articles).set({ status: "rejected", manuallyEdited: true }).where(eq(articles.id, id));
      break;
    case "unpublish":
      await db.update(articles).set({ status: "unpublished", manuallyEdited: true }).where(eq(articles.id, id));
      break;
    case "delete":
      await db.delete(articles).where(eq(articles.id, id));
      return back("/articles", `Article ${id} deleted`);
    case "reprocess":
      await requeueArticles([id]);
      await processArticles({ ids: [id] });
      break;
    default:
      return back(safeRet, "Unknown operation");
  }
  back(safeRet, `Article ${id}: ${op} done`);
}

export async function saveArticleAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  const title = str(f, "title", 300);
  const summary = str(f, "summary", 600);
  const categoryId = int(f, "categoryId");
  if (!Number.isInteger(id) || title.length < 3) return back(`/articles/${id}`, "Headline must be at least 3 characters");
  const [cur] = await db.select().from(articles).where(eq(articles.id, id)).limit(1);
  if (!cur) return back("/articles", "Article not found");
  await db
    .update(articles)
    .set({ title, titleNorm: normalizeTitle(title), summary: summary || null, summaryMethod: summary ? (summary === cur.summary ? cur.summaryMethod : "none") : cur.summaryMethod, manuallyEdited: true, searchText: `${title} ${cur.excerpt ?? ""} ${summary}` })
    .where(eq(articles.id, id));
  if (title !== cur.title || summary !== (cur.summary ?? "")) {
    await db.update(articleTranslations).set({ status: "pending", attempts: 0, nextAttemptAt: null }).where(and(eq(articleTranslations.articleId, id), eq(articleTranslations.status, "done")));
  }
  if (Number.isInteger(categoryId) && categoryId > 0) {
    const [cat] = await db.select().from(categories).where(eq(categories.id, categoryId)).limit(1);
    if (cat) {
      const parentId = cat.parentId ?? cat.id;
      await db.delete(articleCategories).where(eq(articleCategories.articleId, id));
      await db.insert(articleCategories).values({ articleId: id, categoryId: parentId, confidence: 1, isPrimary: true }).onConflictDoNothing();
      if (cat.parentId) await db.insert(articleCategories).values({ articleId: id, categoryId: cat.id, confidence: 1, isPrimary: false }).onConflictDoNothing();
    }
  }
  back(`/articles/${id}`, "Article saved");
}

export async function saveTranslationAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  const lang = str(f, "language", 5);
  const title = str(f, "title", 300);
  const summary = str(f, "summary", 600);
  if (!Number.isInteger(id) || !(LOCALES as readonly string[]).includes(lang) || title.length < 3) return back(`/articles/${id}`, "Invalid translation input");
  await db
    .insert(articleTranslations)
    .values({ articleId: id, language: lang, title, summary: summary || null, status: "reviewed", method: "manual" })
    .onConflictDoUpdate({ target: [articleTranslations.articleId, articleTranslations.language], set: { title, summary: summary || null, status: "reviewed", method: "manual", lastError: null, updatedAt: new Date() } });
  await db.update(articles).set({ searchText: sql`${articles.searchText} || ' ' || ${title} || ' ' || ${summary}` }).where(eq(articles.id, id));
  back(`/articles/${id}`, `Translation (${lang}) saved and marked reviewed`);
}

/* -------------------------------------------------------------- sources */
function readSource(f: FormData) {
  const name = str(f, "name", 120);
  const feedUrl = str(f, "feedUrl", 500);
  const websiteUrl = str(f, "websiteUrl", 500);
  const region = str(f, "region", 30);
  const language = str(f, "language", 5).toLowerCase();
  const reliability = str(f, "reliability", 10);
  const country = str(f, "country", 2).toUpperCase() || null;
  const category = str(f, "category", 60) || null;
  const errs: string[] = [];
  if (name.length < 2) errs.push("name");
  if (!validateExternalUrl(feedUrl).ok) errs.push("feed URL");
  if (!validateExternalUrl(websiteUrl).ok) errs.push("website URL");
  if (!(REGIONS as readonly string[]).includes(region)) errs.push("region");
  if (!/^[a-z]{2,3}$/.test(language)) errs.push("language");
  if (!["high", "medium", "low"].includes(reliability)) errs.push("reliability");
  if (country && !/^[A-Z]{2}$/.test(country)) errs.push("country");
  return { errs, v: { name, feedUrl, websiteUrl, region, language, reliability, country, category, allowExcerpts: f.get("allowExcerpts") === "on" } };
}

export async function addSourceAction(f: FormData) {
  await requireAdmin();
  const { errs, v } = readSource(f);
  if (errs.length) return back("/sources", `Invalid: ${errs.join(", ")}`);
  const key = `${slugify(v.name, 40)}-${Math.random().toString(36).slice(2, 6)}`;
  try {
    await db.insert(sources).values({ ...v, key, type: "rss" });
  } catch {
    return back("/sources", "A source with this feed URL already exists");
  }
  back("/sources", `Source "${v.name}" added`);
}

export async function updateSourceAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  const { errs, v } = readSource(f);
  if (!Number.isInteger(id) || errs.length) return back("/sources", `Invalid: ${errs.join(", ") || "id"}`);
  await db.update(sources).set({ ...v, nextRetryAt: null }).where(eq(sources.id, id));
  back("/sources", "Source updated");
}

export async function toggleSourceAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  if (!Number.isInteger(id)) return back("/sources", "Invalid id");
  await db.update(sources).set({ enabled: sql`not ${sources.enabled}`, nextRetryAt: null, consecutiveFailures: 0 }).where(eq(sources.id, id));
  back("/sources", "Source toggled");
}

export async function testSourceAction(f: FormData) {
  await requireAdmin();
  const r = await testFeed(str(f, "feedUrl", 500));
  back("/sources", `${r.ok ? "✔" : "✖"} ${r.message}${r.sample?.[0] ? ` — e.g. “${r.sample[0].title.slice(0, 80)}”` : ""}`);
}

export async function collectSourceAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  if (!Number.isInteger(id)) return back("/sources", "Invalid id");
  const r = await runCollection({ trigger: "manual", sourceId: id });
  back("/sources", `Collected: ${r.inserted} new, ${r.skipped} skipped, ${r.errors} errors`);
}

/* ----------------------------------------------------------- categories */
export async function saveCategoryAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  const parentRaw = int(f, "parentId");
  const slug = slugify(str(f, "slug", 60), 60);
  const names = { en: str(f, "name_en", 100), ar: str(f, "name_ar", 100), fr: str(f, "name_fr", 100) };
  if (!names.en || !slug) return back("/categories", "English name and slug are required");
  const keywords = str(f, "keywords", 2000).split(",").map((k) => k.trim()).filter(Boolean).slice(0, 80);
  const sensitive = f.get("sensitive") === "on";
  if (Number.isInteger(id) && id > 0) {
    await db.update(categories).set({ names, keywords, sensitive, slug }).where(eq(categories.id, id));
  } else {
    const parentId = Number.isInteger(parentRaw) && parentRaw > 0 ? parentRaw : null;
    try {
      await db.insert(categories).values({ parentId, slug, names, keywords, sensitive, sortOrder: 99 });
    } catch {
      return back("/categories", "Slug already exists at this level");
    }
  }
  clearCategoryCache();
  back("/categories", "Category saved");
}

export async function toggleCategoryAction(f: FormData) {
  await requireAdmin();
  const id = int(f, "id");
  if (!Number.isInteger(id)) return back("/categories", "Invalid id");
  await db.update(categories).set({ enabled: sql`not ${categories.enabled}` }).where(eq(categories.id, id));
  clearCategoryCache();
  back("/categories", "Category toggled");
}

/* ------------------------------------------------------ processing ctrl */
export async function controlAction(f: FormData) {
  await requireAdmin();
  const op = str(f, "op", 30);
  switch (op) {
    case "collect": {
      const r = await runCycle("manual", { forceCollect: true });
      return back("/jobs", "skipped" in r ? r.skipped : `Cycle done: ${r.collection?.inserted ?? 0} new articles, ${r.processing.processed} processed, ${r.translation.done} translated`);
    }
    case "process": {
      const r = await processArticles({ limit: 200 });
      return back("/jobs", `Processed ${r.processed}: ${r.published} published, ${r.review} to review, ${r.duplicates} duplicates, ${r.failed} failed`);
    }
    case "translate": {
      const r = await runTranslations(40);
      return back("/jobs", r.paused ? `Translation paused: ${r.reason}` : `Translated ${r.done}/${r.attempted}`);
    }
    case "retry-failed": {
      const n = await requeueAllFailed();
      const r = await processArticles({ limit: 200 });
      return back("/jobs", `Requeued ${n} failed articles; processed ${r.processed}`);
    }
    case "retry-translations": {
      const n = await retryTranslations();
      return back("/jobs", `${n} failed translations requeued`);
    }
    case "trends": {
      const r = await recomputeTrends();
      return back("/jobs", `Trends recomputed for ${r.topics} topics`);
    }
    case "pause-publishing":
      await setSetting("auto_publish", false);
      return back("/jobs", "Automatic publishing paused – new articles go to review");
    case "resume-publishing":
      await setSetting("auto_publish", true);
      return back("/jobs", "Automatic publishing resumed");
    case "resume-ai":
      await resumeAi();
      return back("/jobs", "AI pause cleared (daily budget still applies)");
    case "publish-pending-ok": {
      const rows = await db.select({ id: articles.id }).from(articles).where(and(eq(articles.status, "pending_review"), eq(articles.sensitive, false)));
      if (rows.length) await db.update(articles).set({ status: "published", publishedOnSiteAt: new Date() }).where(inArray(articles.id, rows.map((r) => r.id)));
      return back("/jobs", `${rows.length} non-sensitive pending articles published`);
    }
  }
  back("/jobs", "Unknown operation");
}

const RANGES: Record<string, [number, number]> = {
  publish_threshold: [0, 1], confidence_threshold: [0, 1], ai_daily_limit: [0, 10000], source_daily_limit: [10, 5000],
  collect_interval_minutes: [10, 1440], process_batch: [1, 500], translate_batch: [1, 200], max_items_per_feed: [1, 100], cluster_window_hours: [6, 240],
};

export async function saveSettingsAction(f: FormData) {
  await requireAdmin();
  for (const [k, [lo, hi]] of Object.entries(RANGES)) {
    const n = Number(f.get(k));
    if (!Number.isFinite(n) || n < lo || n > hi) return back("/jobs", `Setting ${k} must be between ${lo} and ${hi}`);
  }
  for (const k of Object.keys(RANGES)) await setSetting(k as SettingKey, Number(f.get(k)));
  for (const k of ["sensitive_requires_review", "gdelt_enabled", "auto_publish"] as const) await setSetting(k, f.get(k) === "on");
  void DEFAULT_SETTINGS;
  back("/jobs", "Settings saved");
}
