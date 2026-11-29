/**
 * Zero-cost fallback summariser. It never invents content: it condenses the publisher-provided
 * description (already a short excerpt) to at most two sentences / ~280 characters and is labelled
 * "extractive" (publisher excerpt) in the UI – never "AI summary".
 */
import { normalizeText, splitSentences, truncate } from "@/utils/text";

export function summarizeExtractive(title: string, excerpt: string | null | undefined, maxChars = 280): string | null {
  if (!excerpt) return null;
  const clean = excerpt.trim();
  if (clean.length < 30) return null;
  // Excerpts that merely repeat the headline add no information.
  const nt = normalizeText(title);
  const ne = normalizeText(clean);
  if (ne === nt || (ne.startsWith(nt) && ne.length - nt.length < 20)) return null;
  const sentences = splitSentences(clean);
  let out = "";
  for (const s of sentences) {
    if ((out + " " + s).trim().length > maxChars) break;
    out = (out + " " + s).trim();
    if (out.length >= 160) break;
  }
  return truncate(out || clean, maxChars);
}
