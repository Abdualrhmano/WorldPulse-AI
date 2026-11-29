/**
 * Quality validation before publication (pure).
 *
 * score = 0.35 (valid headline + URL + timestamp; -0.15 if the date had to be defaulted)
 *       + 0.15 (publisher excerpt available)
 *       + 0.15 * min(1, classifierConfidence / 0.5)
 *       + reliability bonus (high 0.2 / medium 0.1 / low 0)
 *       + corroboration bonus (0.1 per additional independent publisher, max 0.2)
 * Decision: duplicates are never published; sensitive subjects (conflict, health emergency, elections,
 * disasters) always go to editorial review; otherwise publish when score and confidence pass the
 * configurable thresholds and auto-publish is on.
 */
export interface ValidationInput {
  title: string;
  url: string;
  hasExcerpt: boolean;
  dateDefaulted: boolean;
  classificationConfidence: number;
  sourceReliability: "high" | "medium" | "low" | string;
  sensitive: boolean;
  duplicate: boolean;
  corroboratingPublishers: number; // other distinct publishers in the same event
  attribution: boolean; // source name + URL present
}

export interface ValidationSettings {
  publish_threshold: number;
  confidence_threshold: number;
  auto_publish: boolean;
  sensitive_requires_review: boolean;
}

export interface ValidationResult {
  score: number;
  issues: string[];
  decision: "published" | "pending_review" | "duplicate" | "failed";
}

export function validateForPublication(i: ValidationInput, s: ValidationSettings): ValidationResult {
  const issues: string[] = [];
  if (!i.title || i.title.length < 8) issues.push("headline_too_short");
  if (!i.url) issues.push("missing_url");
  if (!i.attribution) issues.push("missing_attribution");
  if (i.dateDefaulted) issues.push("publication_date_missing_or_invalid");
  if (!i.hasExcerpt) issues.push("no_publisher_excerpt");
  if (i.classificationConfidence < s.confidence_threshold) issues.push("low_classification_confidence");
  if (i.sensitive) issues.push("sensitive_topic_requires_editorial_approval");

  let score = 0.35 - (i.dateDefaulted ? 0.15 : 0);
  if (i.hasExcerpt) score += 0.15;
  score += 0.15 * Math.min(1, i.classificationConfidence / 0.5);
  score += i.sourceReliability === "high" ? 0.2 : i.sourceReliability === "medium" ? 0.1 : 0;
  score += Math.min(0.2, 0.1 * i.corroboratingPublishers);
  score = Math.round(Math.max(0, Math.min(1, score)) * 100) / 100;
  if (score < s.publish_threshold) issues.push("quality_score_below_threshold");

  if (i.duplicate) return { score, issues: [...issues, "duplicate"], decision: "duplicate" };
  if (!i.title || !i.url || !i.attribution) return { score, issues, decision: "failed" };
  if (i.sensitive && s.sensitive_requires_review) return { score, issues, decision: "pending_review" };
  const ok = score >= s.publish_threshold && i.classificationConfidence >= s.confidence_threshold && s.auto_publish;
  return { score, issues, decision: ok ? "published" : "pending_review" };
}
