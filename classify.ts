/**
 * Heuristic, zero-cost multilingual classifier + entity extractor.
 *
 * It is the always-available baseline; when the AI provider is available its answer is merged on top
 * (see services/pipeline.ts) but must still reference categories that exist in the registry.
 *
 * classify(): inputs = title, excerpt, registry of categories with keyword vocabularies.
 *             output = ranked category assignments with confidence, a primary (parent, child) pair.
 * Scoring: every matched keyword adds 1 (+0.5 per extra word in a phrase); matches in the headline count double.
 * Confidence = s1 / (s1 + 1.5), reduced when a competing parent category scored nearly as high.
 */
import { COUNTRIES, COUNTRY_REGION, INDUSTRIES, KNOWN_ORGANIZATIONS, KNOWN_TECHNOLOGIES } from "@/config/geo";
import { normalizeText } from "@/utils/text";

export interface CategoryDef {
  id: number;
  slug: string;
  parentId: number | null;
  keywords: string[];
  sensitive: boolean;
}

export interface ClassificationResult {
  assignments: { categoryId: number; confidence: number; isPrimary: boolean }[];
  primaryParentId: number | null;
  primaryChildId: number | null;
  confidence: number;
  sensitive: boolean;
}

const regexCache = new Map<string, RegExp>();
function keywordRegex(kw: string): RegExp {
  let r = regexCache.get(kw);
  if (!r) {
    const n = normalizeText(kw).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const arabic = /[\u0600-\u06FF]/.test(n);
    // Arabic carries clitics (و/ب/ال prefixes) => substring match; Latin => whole word with optional plural.
    r = arabic ? new RegExp(n) : new RegExp(`(^| )${n}(s|es)?( |$)`);
    regexCache.set(kw, r);
  }
  return r;
}

export function matchKeyword(normalizedText: string, kw: string): boolean {
  return keywordRegex(kw).test(normalizedText);
}

export function classify(
  input: { title: string; excerpt?: string | null; sourceCategorySlug?: string | null },
  cats: CategoryDef[],
): ClassificationResult {
  const title = normalizeText(input.title);
  const body = normalizeText(input.excerpt ?? "");
  const score = new Map<number, number>();
  for (const c of cats) {
    let s = 0;
    for (const kw of c.keywords) {
      const weight = 1 + 0.5 * (kw.trim().split(/\s+/).length - 1);
      if (matchKeyword(title, kw)) s += 2 * weight;
      else if (body && matchKeyword(body, kw)) s += weight;
    }
    if (s > 0) score.set(c.id, s);
  }
  const byId = new Map(cats.map((c) => [c.id, c]));
  const parents = cats.filter((c) => c.parentId === null);
  // Parent score = own score + best child score*0.8 (+ other children 0.3)
  const parentScore = new Map<number, number>();
  const bestChild = new Map<number, { id: number; s: number }>();
  for (const p of parents) {
    let s = score.get(p.id) ?? 0;
    const kids = cats.filter((c) => c.parentId === p.id).map((c) => ({ id: c.id, s: score.get(c.id) ?? 0 }));
    kids.sort((a, b) => b.s - a.s);
    if (kids[0] && kids[0].s > 0) {
      bestChild.set(p.id, kids[0]);
      s += kids[0].s * 0.8 + kids.slice(1).reduce((n, k) => n + k.s * 0.3, 0);
    }
    if (s > 0) parentScore.set(p.id, s);
  }
  const ranked = [...parentScore.entries()].sort((a, b) => b[1] - a[1]);

  if (ranked.length === 0) {
    // Fall back to the publisher's declared category, then to "world" with very low confidence.
    const hint = cats.find((c) => c.parentId === null && c.slug === input.sourceCategorySlug) ?? cats.find((c) => c.parentId === null && c.slug === "world");
    if (!hint) return { assignments: [], primaryParentId: null, primaryChildId: null, confidence: 0, sensitive: false };
    const conf = input.sourceCategorySlug && hint.slug === input.sourceCategorySlug ? 0.3 : 0.1;
    return {
      assignments: [{ categoryId: hint.id, confidence: conf, isPrimary: true }],
      primaryParentId: hint.id,
      primaryChildId: null,
      confidence: conf,
      sensitive: hint.sensitive,
    };
  }

  const [topId, s1] = ranked[0];
  const s2 = ranked[1]?.[1] ?? 0;
  let confidence = s1 / (s1 + 1.5);
  if (s2 > 0) confidence *= 1 - 0.4 * (s2 / s1);
  // Tie-break between "world" (generic) and a specific parent: prefer the specific one.
  const assignments: ClassificationResult["assignments"] = [];
  const chosen = ranked.filter(([, s], i) => i === 0 || (s >= s1 * 0.5 && i < 3));
  let sensitive = false;
  for (const [pid, s] of chosen) {
    const primary = pid === topId;
    const conf = Math.round(Math.min(0.99, (s / (s + 1.5)) * (primary ? 1 : 0.9)) * 100) / 100;
    assignments.push({ categoryId: pid, confidence: conf, isPrimary: primary });
    const child = bestChild.get(pid);
    if (child) assignments.push({ categoryId: child.id, confidence: Math.round(Math.min(0.99, child.s / (child.s + 1.5)) * 100) / 100, isPrimary: false });
    if (byId.get(pid)?.sensitive || (child && byId.get(child.id)?.sensitive)) sensitive = true;
  }
  return {
    assignments,
    primaryParentId: topId,
    primaryChildId: bestChild.get(topId)?.id ?? null,
    confidence: Math.round(confidence * 100) / 100,
    sensitive,
  };
}

/* ----------------------------------------------------------------- entities */
export interface Entities {
  countries: string[];
  organizations: string[];
  people: string[];
  technologies: string[];
  industries: string[];
}

const NOT_PEOPLE = new Set(
  "The A An In On At For With By From After Before Over Under New How Why What When Where Who This That These Those Live Watch Opinion Analysis Video Photos Breaking Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December".split(" "),
);

export function extractEntities(title: string, excerpt?: string | null): Entities {
  const raw = `${title}. ${excerpt ?? ""}`;
  const norm = ` ${normalizeText(raw)} `;
  const titleNorm = ` ${normalizeText(title)} `;

  const counts: [string, number][] = [];
  for (const c of COUNTRIES) {
    let n = 0;
    for (const a of c.aliases) {
      const na = normalizeText(a);
      if (!na) continue;
      const arabic = /[\u0600-\u06FF]/.test(na);
      const has = (t: string) => (arabic ? t.includes(na) : t.includes(` ${na} `) || t.includes(` ${na}s `));
      if (has(titleNorm)) n += 2;
      else if (has(norm)) n += 1;
    }
    if (n > 0) counts.push([c.code, n]);
  }
  counts.sort((a, b) => b[1] - a[1]);

  const findList = (list: string[]) =>
    list.filter((x) => {
      const n = normalizeText(x);
      if (!n) return false;
      if (/[\u0600-\u06FF]/.test(n)) return norm.includes(n);
      // short acronyms must match as capitalised/upper tokens in the raw text to avoid noise ("AI" vs "ai")
      if (x.length <= 4 && x === x.toUpperCase()) return new RegExp(`(^|[^A-Za-z])${x}([^A-Za-z]|$)`).test(raw);
      return norm.includes(` ${n} `) || norm.includes(` ${n}s `);
    });

  const organizations = [...new Set(findList(KNOWN_ORGANIZATIONS))].slice(0, 8);
  const technologies = [...new Set(findList(KNOWN_TECHNOLOGIES))].slice(0, 8);
  const industries = Object.entries(INDUSTRIES)
    .filter(([, kws]) => kws.some((k) => matchKeyword(norm.trim(), k)))
    .map(([k]) => k)
    .slice(0, 4);

  // People: two or three consecutive capitalised Latin words that are not known orgs/countries.
  const people: string[] = [];
  const known = new Set([...organizations, ...technologies].map((x) => x.toLowerCase()));
  for (const m of raw.matchAll(/\b([A-Z][a-zà-ÿ'’-]{2,})(?:\s+(?:[A-Z]\.\s+)?([A-Z][a-zà-ÿ'’-]{2,}))(?:\s+([A-Z][a-zà-ÿ'’-]{2,}))?/g)) {
    const words = [m[1], m[2], m[3]].filter(Boolean);
    if (words.some((w) => NOT_PEOPLE.has(w))) continue;
    const name = words.join(" ");
    if (known.has(name.toLowerCase())) continue;
    const nn = normalizeText(name);
    if (COUNTRIES.some((c) => c.aliases.some((a) => normalizeText(a) === nn))) continue;
    if (!people.includes(name)) people.push(name);
    if (people.length >= 5) break;
  }

  return {
    countries: counts.slice(0, 5).map(([c]) => c),
    organizations,
    people,
    technologies,
    industries,
  };
}

export function primaryGeo(entities: Entities, sourceRegion?: string | null): { country: string | null; region: string | null } {
  const country = entities.countries[0] ?? null;
  const region = country ? COUNTRY_REGION[country] ?? null : sourceRegion && sourceRegion !== "global" ? sourceRegion : null;
  return { country, region };
}
