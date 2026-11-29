/**
 * One scheduler cycle: collect (if due) -> process -> translate -> trends.
 * Invoked by (a) the in-process scheduler (instrumentation.ts), (b) POST /api/cron/run – the target of a
 * Cloudflare Cron Trigger / GitHub Actions schedule, or (c) admin buttons. Never by visitor requests.
 */
import { runCollection, type CollectionSummary } from "@/modules/collection/collect";
import { runTranslations, type TranslateReport } from "@/modules/translation/translate";
import { recomputeTrends } from "@/modules/trends/trends";
import { processArticles, type ProcessReport } from "./pipeline";
import { getRaw, getSettings, setRaw } from "./settings";

export interface CycleReport {
  collection: CollectionSummary | null;
  processing: ProcessReport;
  translation: TranslateReport;
  trends: { topics: number; eventsRemoved: number } | null;
}

let cycling = false;
export const isCycling = () => cycling;

export async function runCycle(trigger: "cron" | "manual" | "startup", opts: { forceCollect?: boolean } = {}): Promise<CycleReport | { skipped: string }> {
  if (cycling) return { skipped: "cycle already running" };
  cycling = true;
  try {
    const settings = await getSettings();
    const last = await getRaw<string | null>("last_collection_at", null);
    const due = opts.forceCollect || !last || Date.now() - new Date(last).getTime() >= settings.collect_interval_minutes * 60000;
    const collection = due ? await runCollection({ trigger }) : null;
    // Drain the processing queue in bounded batches so one cycle cannot run forever.
    const processing: ProcessReport = { processed: 0, published: 0, review: 0, duplicates: 0, failed: 0, aiUsed: 0 };
    for (let i = 0; i < 6; i++) {
      const r = await processArticles();
      processing.processed += r.processed;
      processing.published += r.published;
      processing.review += r.review;
      processing.duplicates += r.duplicates;
      processing.failed += r.failed;
      processing.aiUsed += r.aiUsed;
      if (r.processed + r.failed === 0) break;
    }
    const translation = await runTranslations();
    const trends = await recomputeTrends();
    await setRaw("last_cycle_at", new Date().toISOString());
    return { collection, processing, translation, trends };
  } finally {
    cycling = false;
  }
}
