/**
 * GDELT DOC 2.0 API discovery (free, no key). https://blog.gdeltproject.org/gdelt-doc-2-0-api-debuts/
 * GDELT returns metadata only (headline, URL, domain, language, seen time) – exactly what we are
 * allowed to republish. It asks for at most one request every 5 seconds, so the collector issues a
 * single query per run and treats a non-JSON reply as "rate limited – try again later".
 */
import { validateExternalUrl } from "@/utils/url";

export interface GdeltItem {
  url: string;
  title: string;
  publishedAt: Date;
  domain: string;
  language: string | null;
}

export const GDELT_LANG: Record<string, string> = { english: "en", french: "fr", arabic: "ar" };

export function buildGdeltUrl(query: string, maxRecords = 50, timespan = "90min"): string {
  const p = new URLSearchParams({ query, mode: "artlist", maxrecords: String(maxRecords), format: "json", timespan, sort: "datedesc" });
  return `https://api.gdeltproject.org/api/v2/doc/doc?${p.toString()}`;
}

/** "20250131T093000Z" -> Date (UTC) */
export function parseGdeltDate(s: string): Date | null {
  const m = s?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function parseGdelt(body: string): GdeltItem[] {
  let json: any;
  try {
    json = JSON.parse(body);
  } catch {
    throw new Error(/limit requests/i.test(body) ? "GDELT rate limit (1 request / 5 s) – will retry on next run" : "GDELT returned a non-JSON response");
  }
  const list: any[] = Array.isArray(json?.articles) ? json.articles : [];
  const out: GdeltItem[] = [];
  for (const a of list) {
    if (typeof a?.url !== "string" || typeof a?.title !== "string") continue;
    if (!validateExternalUrl(a.url).ok) continue;
    const publishedAt = parseGdeltDate(a.seendate);
    const domain = String(a.domain ?? "").toLowerCase();
    if (!publishedAt || !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(domain)) continue;
    const title = a.title.replace(/\s+/g, " ").trim();
    if (title.length < 10) continue;
    out.push({ url: a.url, title, publishedAt, domain, language: GDELT_LANG[String(a.language ?? "").toLowerCase()] ?? null });
  }
  return out;
}
