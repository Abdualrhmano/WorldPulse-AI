/**
 * Translation queue worker.
 * Rows in `article_translations` are created `pending` by the pipeline (one per supported language that
 * differs from the article's language). The worker translates headline and summary with the Workers AI
 * translation model, verifies the result (non-empty, plausible length, numbers preserved) and stores it.
 * Quota exhaustion stops the worker without touching the queue; the original article stays fully usable
 * and is never labelled "translated" until a row reaches `done`/`reviewed`.
 * Retries: up to 5 attempts, next attempt after 10 min x 2^attempts.
 */
import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { db } from "@/db";
import { articleTranslations, articles, processingJobs } from "@/db/schema";
import { AiUnavailableError, aiTranslate } from "@/modules/ai/workers-ai";
import { checkTranslation } from "@/modules/summarization/verify";
import { addUsage, aiStatus } from "@/server/services/usage";
import { getSettings } from "@/server/services/settings";

export interface TranslateReport {
  attempted: number;
  done: number;
  failed: number;
  paused: boolean;
  reason?: string;
}

export async function runTranslations(limit?: number): Promise<TranslateReport> {
  const settings = await getSettings();
  const max = limit ?? settings.translate_batch;
  const report: TranslateReport = { attempted: 0, done: 0, failed: 0, paused: false };
  const st = await aiStatus();
  if (!st.available) return { ...report, paused: true, reason: st.reason ?? "AI unavailable" };

  const rows = await db
    .select({ t: articleTranslations, a: articles })
    .from(articleTranslations)
    .innerJoin(articles, eq(articles.id, articleTranslations.articleId))
    .where(
      and(
        eq(articles.status, "published"),
        eq(articleTranslations.status, "pending"),
        or(isNull(articleTranslations.nextAttemptAt), lte(articleTranslations.nextAttemptAt, new Date())),
      ),
    )
    .orderBy(asc(articleTranslations.attempts), sql`${articles.publishedAt} desc`)
    .limit(max);

  for (const { t, a } of rows) {
    const t0 = Date.now();
    report.attempted++;
    const [job] = await db.insert(processingJobs).values({ articleId: a.id, kind: "translate", language: t.language, status: "running", attempts: t.attempts + 1 }).returning({ id: processingJobs.id });
    try {
      const title = await aiTranslate(a.title, a.language, t.language);
      const tc = checkTranslation(a.title, title);
      if (!tc.ok) throw new Error(`Translation check failed (title): ${tc.problems.join(",")}`);
      let summary: string | null = null;
      if (a.summary) {
        summary = await aiTranslate(a.summary, a.language, t.language);
        const sc = checkTranslation(a.summary, summary);
        if (!sc.ok) throw new Error(`Translation check failed (summary): ${sc.problems.join(",")}`);
      }
      await db.update(articleTranslations).set({ title, summary, status: "done", method: "ai", lastError: null, attempts: t.attempts + 1, updatedAt: new Date() }).where(eq(articleTranslations.id, t.id));
      await db.update(articles).set({ searchText: sql`${articles.searchText} || ' ' || ${title} || ' ' || ${summary ?? ""}` }).where(eq(articles.id, a.id));
      await db.update(processingJobs).set({ status: "done", durationMs: Date.now() - t0, finishedAt: new Date() }).where(eq(processingJobs.id, job.id));
      await addUsage("translations_done");
      report.done++;
    } catch (e) {
      const msg = (e instanceof Error ? e.message : "error").slice(0, 300);
      if (e instanceof AiUnavailableError) {
        await db.update(processingJobs).set({ status: "paused", lastError: msg, finishedAt: new Date() }).where(eq(processingJobs.id, job.id));
        report.paused = true;
        report.reason = msg;
        break;
      }
      const attempts = t.attempts + 1;
      await db
        .update(articleTranslations)
        .set({ attempts, lastError: msg, status: attempts >= 5 ? "failed" : "pending", nextAttemptAt: new Date(Date.now() + 10 * 60000 * 2 ** attempts), updatedAt: new Date() })
        .where(eq(articleTranslations.id, t.id));
      await db.update(processingJobs).set({ status: "failed", lastError: msg, durationMs: Date.now() - t0, finishedAt: new Date() }).where(eq(processingJobs.id, job.id));
      report.failed++;
    }
  }
  return report;
}

/** Admin: put failed (or all non-reviewed) translations of the given articles back into the queue. */
export async function retryTranslations(opts: { articleIds?: number[] } = {}): Promise<number> {
  const where = opts.articleIds?.length
    ? and(inArray(articleTranslations.articleId, opts.articleIds), inArray(articleTranslations.status, ["failed", "pending", "done"]))
    : eq(articleTranslations.status, "failed");
  const res = await db.update(articleTranslations).set({ status: "pending", attempts: 0, nextAttemptAt: null, lastError: null }).where(where).returning({ id: articleTranslations.id });
  return res.length;
}
