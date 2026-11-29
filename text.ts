/** Pure text helpers shared by deduplication, clustering, classification and search. */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—",
  rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", eacute: "é", egrave: "è", agrave: "à",
  ccedil: "ç", ecirc: "ê", ocirc: "ô", icirc: "î", ucirc: "û", laquo: "«", raquo: "»",
};

export function decodeEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => safeCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => safeCodePoint(parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => NAMED_ENTITIES[n.toLowerCase()] ?? m);
}

function safeCodePoint(n: number): string {
  try {
    return n > 0 && n < 0x10ffff ? String.fromCodePoint(n) : "";
  } catch {
    return "";
  }
}

/** Remove markup (feeds are untrusted – we never render HTML from them) and collapse whitespace. */
export function stripHtml(input: string): string {
  const noTags = input
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<\/?(?:b|i|em|strong|a|span|u|small|sup|sub|font|mark|abbr|cite)\b[^>]*>/gi, "") // inline tags: no word break
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(noTags).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
}

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const lastSpace = cut.lastIndexOf(" ");
  return (lastSpace > max * 0.6 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:.\-–—]+$/, "") + "…";
}

/** Strip Arabic diacritics/tatweel and unify letter variants so Arabic matching is stable. */
export function normalizeArabic(s: string): string {
  return s
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه");
}

/** Lower-case, de-accent (Latin), strip punctuation. */
export function normalizeText(s: string): string {
  return normalizeArabic(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Normalised headline used for exact duplicate comparison; drops trailing " - Publisher" suffixes. */
export function normalizeTitle(title: string): string {
  const base = title.replace(/\s+[-–—|]\s+[^-–—|]{2,40}$/, "");
  return normalizeText(base);
}

const STOPWORDS = new Set(
  (
    "the a an and or of to in on at for with by from as is are was were be been it its this that these those after before over under into " +
    "new says say said will would could has have had not but about up out more than who what when where how why us their his her they " +
    "le la les un une des du de et en au aux pour par sur dans que qui est sont a ce cette ces son sa ses il elle ils nous vous ne pas plus avec apres avant selon " +
    "في من على الى إلى عن مع هذا هذه ذلك التي الذي التى بعد قبل بين كان كانت ان أن إن او أو ثم قد لا ما هو هي"
  )
    .split(/\s+/)
    .map(normalizeText),
);

export function tokenize(s: string, minLen = 3): string[] {
  return normalizeText(s)
    .split(" ")
    .filter((t) => t.length >= minLen && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

export function jaccard<T>(a: Iterable<T>, b: Iterable<T>): number {
  const A = new Set(a);
  const B = new Set(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  for (const x of A) if (B.has(x)) inter++;
  return inter / (A.size + B.size - inter);
}

/** Character-trigram Jaccard: robust to small wording changes, cheap, language agnostic. */
export function trigramSimilarity(a: string, b: string): number {
  const grams = (s: string) => {
    const n = ` ${normalizeText(s)} `;
    const out: string[] = [];
    for (let i = 0; i < n.length - 2; i++) out.push(n.slice(i, i + 3));
    return out;
  };
  return jaccard(grams(a), grams(b));
}

export function slugify(s: string, max = 60): string {
  const base = normalizeText(s)
    .replace(/[^a-z0-9\s-]/g, " ") // keep ASCII slug; Arabic titles fall back to id suffix
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, max)
    .replace(/-+$/, "");
  return base || "story";
}

/** Small stable non-crypto hash (FNV-1a) for slug suffixes. */
export function shortHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** Sentence splitter that handles Latin and Arabic terminators. */
export function splitSentences(s: string): string[] {
  return s
    .split(/(?<=[.!?؟…])\s+/)
    .map((x) => x.trim())
    .filter(Boolean);
}
