/** Central, framework-free configuration. Safe to import from client and server code. */

export const LOCALES = ["en", "ar", "fr"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

export function isLocale(v: string): v is Locale {
  return (LOCALES as readonly string[]).includes(v);
}

export const RTL_LOCALES: readonly string[] = ["ar"];
export const dirOf = (l: string) => (RTL_LOCALES.includes(l) ? "rtl" : "ltr");

/** Native language names – used by the language selector. Add a language here + in dictionaries to extend. */
export const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  ar: "العربية",
  fr: "Français",
};

/** Intl locale tags for date formatting. */
export const INTL_TAG: Record<string, string> = { en: "en-GB", ar: "ar", fr: "fr-FR" };

export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");

export const REGIONS = [
  "africa",
  "asia",
  "europe",
  "middle-east",
  "north-america",
  "south-america",
  "oceania",
  "global",
] as const;
export type Region = (typeof REGIONS)[number];

/** Top-level navigation category slugs (the labels come from the categories table). */
export const NAV_CATEGORY_SLUGS = [
  "world",
  "politics",
  "technology",
  "cybersecurity",
  "business",
  "science",
  "environment",
  "sports",
  "entertainment",
] as const;

/** Runtime-tunable settings (stored in system_settings; these are defaults). */
export const DEFAULT_SETTINGS = {
  /** Articles scoring above this quality score are auto-published (unless sensitive). */
  publish_threshold: 0.6,
  /** Minimum classifier confidence for auto-publication. */
  confidence_threshold: 0.25,
  auto_publish: true,
  /** High-risk subjects (conflict, health emergencies, elections, disasters) wait for an editor when true. */
  sensitive_requires_review: true,
  /** Daily budget of estimated Workers-AI "neurons" we allow ourselves (free tier is 10 000/day). */
  ai_daily_limit: 8000,
  /** Max outbound feed requests per UTC day (all sources). */
  source_daily_limit: 800,
  /** Max articles processed per processor run. */
  process_batch: 80,
  /** Max translations attempted per run. */
  translate_batch: 20,
  /** Hours of history used for duplicate/cluster comparison. */
  cluster_window_hours: 72,
  /** Minimum minutes between collection runs of the in-process scheduler. */
  collect_interval_minutes: 60,
  /** Items kept per feed per run. */
  max_items_per_feed: 20,
  /** GDELT queries, one executed per run (GDELT asks for max 1 request / 5 s). */
  gdelt_queries: [
    { query: "(news OR world) sourcelang:english", language: "en" },
    { query: "(actualites OR monde) sourcelang:french", language: "fr" },
    { query: "(اخبار OR العالم) sourcelang:arabic", language: "ar" },
  ],
  gdelt_enabled: true,
} as const;

export type SettingKey = keyof typeof DEFAULT_SETTINGS;

export const AI_DEFAULTS = {
  textModel: "@cf/meta/llama-3.1-8b-instruct-fp8",
  translationModel: "@cf/meta/m2m100-1.2b",
  /** Published neuron prices per million tokens for the default text model (developers.cloudflare.com/workers-ai/platform/pricing). */
  neuronsPerMInput: 13778,
  neuronsPerMOutput: 26128,
};

export const USER_AGENT = "WorldPulseBot/1.0 (+news-aggregator; respects robots.txt; headlines+links only)";
