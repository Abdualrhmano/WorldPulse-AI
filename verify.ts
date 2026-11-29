/**
 * Factual-consistency and translation-completeness checks (pure).
 *
 * checkSummaryFacts: an AI summary is rejected if it contains a number or a quoted passage that does
 * not appear in the source material (headline + excerpt) – this blocks fabricated statistics and quotes.
 * checkTranslation: a translation must be non-empty, of plausible length and keep every number.
 */
const NUM = /\d[\d.,]*/g;
const digitsOnly = (s: string) =>
  s
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));

export function numbersIn(s: string): string[] {
  return (digitsOnly(s).match(NUM) ?? []).map((n) => n.replace(/[.,]+$/, "").replace(/[.,]/g, ""));
}

export function checkSummaryFacts(summary: string, source: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  const srcNums = new Set(numbersIn(source));
  for (const n of numbersIn(summary)) if (!srcNums.has(n)) problems.push(`number_not_in_source:${n}`);
  const quotes = summary.match(/["“«]([^"”»]{6,})["”»]/g) ?? [];
  for (const q of quotes) {
    const inner = q.slice(1, -1).trim().toLowerCase();
    if (!source.toLowerCase().includes(inner)) problems.push("quote_not_in_source");
  }
  if (summary.length < 20) problems.push("too_short");
  if (summary.length > 600) problems.push("too_long");
  return { ok: problems.length === 0, problems };
}

export function checkTranslation(source: string, translated: string): { ok: boolean; problems: string[] } {
  const problems: string[] = [];
  if (!translated || translated.trim().length === 0) return { ok: false, problems: ["empty"] };
  const ratio = translated.length / Math.max(1, source.length);
  if (ratio < 0.3 || ratio > 3.5) problems.push("length_ratio");
  const out = new Set(numbersIn(translated));
  for (const n of numbersIn(source)) if (!out.has(n)) problems.push(`number_lost:${n}`);
  if (translated.trim().toLowerCase() === source.trim().toLowerCase() && source.length > 25) problems.push("untranslated");
  return { ok: problems.length === 0, problems };
}
