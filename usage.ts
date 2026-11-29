/**
 * Resource-management layer: usage counters + quota gates.
 * Every external call (AI, feed fetch) must go through `canUse*()` before and `addUsage()` after.
 */
import { eq, gte, sql } from "drizzle-orm";
import { db } from "@/db";
import { usageMetrics } from "@/db/schema";
import { getRaw, getSettings, setRaw } from "./settings";

export type Metric =
  | "ai_requests"
  | "ai_units"
  | "ai_failures"
  | "source_requests"
  | "failed_requests"
  | "processing_ms"
  | "articles_ingested"
  | "translations_done";

export const utcDay = (d = new Date()) => d.toISOString().slice(0, 10);

export async function addUsage(metric: Metric, value = 1): Promise<void> {
  if (!value) return;
  try {
    await db
      .insert(usageMetrics)
      .values({ day: utcDay(), metric, value: Math.round(value) })
      .onConflictDoUpdate({
        target: [usageMetrics.day, usageMetrics.metric],
        set: { value: sql`${usageMetrics.value} + ${Math.round(value)}` },
      });
  } catch {
    /* metrics must never break processing */
  }
}

export async function usageToday(): Promise<Record<string, number>> {
  const rows = await db.select().from(usageMetrics).where(eq(usageMetrics.day, utcDay()));
  return Object.fromEntries(rows.map((r) => [r.metric, Number(r.value)]));
}

export async function usageHistory(days = 7) {
  const since = utcDay(new Date(Date.now() - (days - 1) * 86400000));
  return db.select().from(usageMetrics).where(gte(usageMetrics.day, since)).orderBy(usageMetrics.day);
}

export function aiConfigured(): boolean {
  return Boolean(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN);
}

export function nextUtcMidnight(): Date {
  const d = new Date();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5, 0));
}

export interface AiStatus {
  configured: boolean;
  paused: boolean;
  pausedUntil: string | null;
  unitsUsed: number;
  unitsLimit: number;
  requests: number;
  available: boolean;
  reason: string | null;
}

/** AI is available only when configured, not provider-paused (quota hit), and under our own daily budget. */
export async function aiStatus(): Promise<AiStatus> {
  const [settings, usage, pausedUntil] = await Promise.all([getSettings(), usageToday(), getRaw<string | null>("ai_paused_until", null)]);
  const configured = aiConfigured();
  const paused = Boolean(pausedUntil && new Date(pausedUntil) > new Date());
  const unitsUsed = usage.ai_units ?? 0;
  const overBudget = unitsUsed >= settings.ai_daily_limit;
  let reason: string | null = null;
  if (!configured) reason = "Workers AI credentials not configured (heuristic mode)";
  else if (paused) reason = `Provider quota reached – paused until ${pausedUntil}`;
  else if (overBudget) reason = "Daily AI budget reached – resumes at 00:05 UTC";
  return {
    configured,
    paused,
    pausedUntil: paused ? pausedUntil : null,
    unitsUsed,
    unitsLimit: settings.ai_daily_limit,
    requests: usage.ai_requests ?? 0,
    available: configured && !paused && !overBudget,
    reason,
  };
}

export async function pauseAiUntilReset(): Promise<void> {
  await setRaw("ai_paused_until", nextUtcMidnight().toISOString());
}

export async function resumeAi(): Promise<void> {
  await setRaw("ai_paused_until", null);
}

export async function canFetchSources(): Promise<boolean> {
  const [settings, usage] = await Promise.all([getSettings(), usageToday()]);
  return (usage.source_requests ?? 0) < settings.source_daily_limit;
}

export async function sourceRequestsToday(): Promise<number> {
  return (await usageToday()).source_requests ?? 0;
}

