import { eq } from "drizzle-orm";
import { db } from "@/db";
import { systemSettings } from "@/db/schema";
import { DEFAULT_SETTINGS, type SettingKey } from "@/config/app";

export type Settings = { -readonly [K in keyof typeof DEFAULT_SETTINGS]: (typeof DEFAULT_SETTINGS)[K] extends boolean ? boolean : (typeof DEFAULT_SETTINGS)[K] extends number ? number : (typeof DEFAULT_SETTINGS)[K] extends readonly unknown[] ? { query: string; language: string }[] : never };

let cache: { at: number; values: Record<string, unknown> } | null = null;

async function loadAll(): Promise<Record<string, unknown>> {
  if (cache && Date.now() - cache.at < 5000) return cache.values;
  const rows = await db.select().from(systemSettings);
  const values = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  cache = { at: Date.now(), values };
  return values;
}

/** Settings with defaults applied. Values from the DB are type-checked against the default's type. */
export async function getSettings(): Promise<Settings> {
  const stored = await loadAll();
  const out: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(DEFAULT_SETTINGS)) {
    const d = (DEFAULT_SETTINGS as Record<string, unknown>)[k];
    const v = stored[k];
    if (v !== undefined && typeof v === typeof d && Array.isArray(v) === Array.isArray(d)) out[k] = v;
  }
  return out as Settings;
}

export async function getRaw<T>(key: string, fallback: T): Promise<T> {
  const stored = await loadAll();
  return (stored[key] as T) ?? fallback;
}

export async function setRaw(key: string, value: unknown): Promise<void> {
  await db
    .insert(systemSettings)
    .values({ key, value })
    .onConflictDoUpdate({ target: systemSettings.key, set: { value, updatedAt: new Date() } });
  cache = null;
}

export async function setSetting(key: SettingKey, value: unknown): Promise<void> {
  await setRaw(key, value);
}

export async function deleteRaw(key: string): Promise<void> {
  await db.delete(systemSettings).where(eq(systemSettings.key, key));
  cache = null;
}
