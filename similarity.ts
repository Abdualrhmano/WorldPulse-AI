/**
 * Story clustering score (pure).
 *
 * An article joins an existing event when:
 *   - it was published within the clustering window of the event's latest update, AND
 *   - it shares >= 3 significant headline tokens with the event vocabulary, or >= 2 tokens plus a
 *     shared named entity (organisation / person / technology), AND
 *   - its coverage score >= 0.4, where
 *       score = 0.7 * shared/|articleTokens| + 0.2 * entityOverlap + 0.1 * timeProximity.
 * Country mentions are deliberately NOT part of the entity overlap (two different stories about the
 * same country must not merge); a conflicting primary country with no shared entity vetoes a merge.
 */
import { tokenize } from "@/utils/text";

/** Very small language-agnostic stemmer so "strikes/strike", "elections/election" align. */
export function stem(t: string): string {
  if (/[\u0600-\u06FF]/.test(t)) return t.replace(/^(ال|وال|بال|لل)/, "");
  if (t.length > 5 && t.endsWith("ing")) return t.slice(0, -3);
  if (t.length > 4 && t.endsWith("ed")) return t.slice(0, -2);
  if (t.length > 4 && t.endsWith("es")) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s")) return t.slice(0, -1);
  return t;
}

export function clusterTokens(title: string): string[] {
  return [...new Set(tokenize(title, 3).map(stem))];
}

export function entityKeys(e: { organizations: string[]; people: string[]; technologies: string[] }): string[] {
  return [...new Set([...e.organizations, ...e.people, ...e.technologies].map((x) => x.toLowerCase()))];
}

export interface ClusterArticle {
  tokens: string[];
  entityKeys: string[];
  publishedAt: Date;
  country: string | null;
}
export interface ClusterEvent {
  keywords: string[];
  entityKeys: string[];
  lastUpdatedAt: Date;
  firstSeenAt: Date;
  country?: string | null;
}

export function clusterScore(a: ClusterArticle, ev: ClusterEvent, windowHours = 72): number {
  const hoursFromLast = Math.abs(a.publishedAt.getTime() - ev.lastUpdatedAt.getTime()) / 3600000;
  const hoursFromFirst = Math.abs(a.publishedAt.getTime() - ev.firstSeenAt.getTime()) / 3600000;
  if (Math.min(hoursFromLast, hoursFromFirst) > windowHours) return 0;
  if (a.tokens.length === 0) return 0;
  const vocab = new Set(ev.keywords);
  const shared = a.tokens.filter((t) => vocab.has(t)).length;
  const evEntities = new Set(ev.entityKeys);
  const sharedEntities = a.entityKeys.filter((k) => evEntities.has(k)).length;
  if (!(shared >= 3 || (shared >= 2 && sharedEntities >= 1))) return 0;
  if (a.country && ev.country && a.country !== ev.country && sharedEntities === 0) return 0;
  const coverage = shared / a.tokens.length;
  const entityOverlap = a.entityKeys.length ? sharedEntities / a.entityKeys.length : 0;
  const time = Math.max(0, 1 - Math.min(hoursFromLast, hoursFromFirst) / windowHours);
  const score = 0.7 * coverage + 0.2 * entityOverlap + 0.1 * time;
  return score >= 0.4 ? score : 0;
}

/** Merge new article vocabulary into the event vocabulary; recently matched tokens move to the front. */
export function mergeKeywords(existing: string[], tokens: string[], cap = 50): string[] {
  const set = new Set(existing);
  const matched = tokens.filter((t) => set.has(t));
  const fresh = tokens.filter((t) => !set.has(t));
  return [...new Set([...matched, ...existing, ...fresh])].slice(0, cap);
}
