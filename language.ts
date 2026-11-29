/**
 * Lightweight language detection (no external service, zero quota).
 * Algorithm: script ratio first (Arabic block), then Latin stop-word voting between en/fr (and a few
 * other Latin languages so they are not mislabelled). Returns an ISO 639-1 code and a confidence (0-1).
 */
const LATIN_STOP: Record<string, string[]> = {
  en: "the and of to in is for on that with as are was by from this at it be an has have will not but after over says".split(" "),
  fr: "le la les des du de et en un une est pour que qui dans sur par au aux avec ce cette son sont pas plus il elle ont selon apres".split(" "),
  es: "el los las del y en un una es para que por con su se al lo como mas pero sus".split(" "),
  de: "der die das und ist von zu den mit nicht ein eine für auf dem sich auch nach wird".split(" "),
  pt: "o os as do da dos das e em um uma para que por com não se na no mais como".split(" "),
  it: "il lo gli le di del della e in un una per che con non è sono più come alla".split(" "),
};

export function detectLanguage(text: string, fallback = "en"): { language: string; confidence: number } {
  const sample = text.slice(0, 600);
  const letters = sample.match(/\p{L}/gu) ?? [];
  if (letters.length < 8) return { language: fallback, confidence: 0.3 };
  const arabic = (sample.match(/[\u0600-\u06FF]/g) ?? []).length;
  if (arabic / letters.length > 0.4) return { language: "ar", confidence: Math.min(1, arabic / letters.length + 0.2) };
  const cjk = (sample.match(/[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]/g) ?? []).length;
  if (cjk / letters.length > 0.4) return { language: /[\u3040-\u30ff]/.test(sample) ? "ja" : /[\uac00-\ud7af]/.test(sample) ? "ko" : "zh", confidence: 0.8 };
  if ((sample.match(/[\u0400-\u04FF]/g) ?? []).length / letters.length > 0.4) return { language: "ru", confidence: 0.8 };

  const words = sample.toLowerCase().normalize("NFC").split(/[^\p{L}']+/u).filter(Boolean);
  const scores: Record<string, number> = {};
  for (const [lang, list] of Object.entries(LATIN_STOP)) {
    const set = new Set(list);
    scores[lang] = words.reduce((n, w) => n + (set.has(w) ? 1 : 0), 0);
  }
  // Diacritics are strong French signals
  scores.fr += (sample.match(/[éèêàçùôîû]/gi) ?? []).length * 0.3;
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);
  const [best, second] = ranked;
  if (best[1] < 1.5) return { language: fallback, confidence: 0.3 };
  const confidence = Math.min(1, 0.5 + (best[1] - (second?.[1] ?? 0)) / Math.max(4, words.length / 2));
  return { language: best[0], confidence };
}
