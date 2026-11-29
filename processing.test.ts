// Run: npx tsx --test tests/*.test.ts   (integration tests need DATABASE_URL: npx tsx --env-file=.env --test tests/*.test.ts)
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFeed } from "@/modules/collection/parse-feed";
import { parseGdelt, parseGdeltDate } from "@/modules/collection/gdelt";
import { parseRobots } from "@/modules/collection/safe-fetch";
import { detectLanguage } from "@/modules/classification/language";
import { classify, extractEntities, type CategoryDef } from "@/modules/classification/classify";
import { compareForDuplicate } from "@/modules/deduplication/similarity";
import { clusterScore, clusterTokens, entityKeys } from "@/modules/clustering/similarity";
import { checkSummaryFacts, checkTranslation } from "@/modules/summarization/verify";
import { summarizeExtractive } from "@/modules/summarization/extractive";
import { validateForPublication } from "@/modules/publishing/validate";
import { canonicalizeUrl, safeRedirectPath, validateExternalUrl } from "@/utils/url";
import { normalizeTitle, stripHtml } from "@/utils/text";
import { hashPassword, passwordProblems, verifyPassword } from "@/server/authentication/password";

const RSS = `<?xml version="1.0"?><rss version="2.0"><channel><title>T</title>
<item><title>Quake hits coast</title><link>https://example.com/a?utm_source=x</link><pubDate>Mon, 02 Jan 2023 10:00:00 +0200</pubDate><description><![CDATA[<p>Strong &amp; deadly <b>quake</b>.</p><script>alert(1)</script>]]></description></item>
<item><title>Bad link</title><link>javascript:alert(1)</link></item>
<item><title>No date</title><link>https://example.com/b</link></item></channel></rss>`;
const ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><entry><title>Atom story</title><link rel="alternate" href="https://example.org/s"/><updated>2023-03-04T05:06:07Z</updated><summary>Short</summary><id>tag:1</id></entry></feed>`;

test("RSS: parses, strips markup, normalises UTC dates, rejects unsafe links", () => {
  const f = parseFeed(RSS);
  assert.equal(f.format, "rss");
  assert.equal(f.items.length, 2);
  assert.equal(f.skipped, 1);
  assert.equal(f.items[0].publishedAt?.toISOString(), "2023-01-02T08:00:00.000Z");
  assert.equal(f.items[0].description, "Strong & deadly quake.");
  assert.ok(f.items[1].issues.includes("missing_date"));
});
test("Atom feeds parse", () => {
  const f = parseFeed(ATOM);
  assert.equal(f.format, "atom");
  assert.equal(f.items[0].url, "https://example.org/s");
});
test("Malformed / unknown feeds throw", () => {
  assert.throws(() => parseFeed("<html><body>nope</body></html>"));
  assert.throws(() => parseFeed(""));
});
test("GDELT parsing", () => {
  assert.equal(parseGdeltDate("20250131T093000Z")?.toISOString(), "2025-01-31T09:30:00.000Z");
  const items = parseGdelt(JSON.stringify({ articles: [{ url: "https://news.example.com/x", title: "A reasonably long title", seendate: "20250131T093000Z", domain: "news.example.com", language: "French" }, { url: "http://127.0.0.1/x", title: "Evil private link title", seendate: "20250131T093000Z", domain: "evil.com" }] }));
  assert.equal(items.length, 1);
  assert.equal(items[0].language, "fr");
  assert.throws(() => parseGdelt("Please limit requests to one every 5 seconds"), /rate limit/);
});
test("robots.txt parsing", () => {
  assert.deepEqual(parseRobots("User-agent: *\nDisallow: /private\nDisallow: /*x"), ["/private"]);
  assert.deepEqual(parseRobots("User-agent: *\nDisallow: /a\nUser-agent: WorldPulseBot\nDisallow: /b"), ["/b"]);
});

test("language detection en/fr/ar", () => {
  assert.equal(detectLanguage("The government said that the talks will resume after the weekend").language, "en");
  assert.equal(detectLanguage("Le gouvernement a annoncé que les discussions reprendront après le week-end").language, "fr");
  assert.equal(detectLanguage("أعلنت الحكومة أن المحادثات ستستأنف بعد نهاية الأسبوع").language, "ar");
});

const cats: CategoryDef[] = [
  { id: 1, slug: "technology", parentId: null, keywords: ["technology", "software"], sensitive: false },
  { id: 2, slug: "artificial-intelligence", parentId: 1, keywords: ["artificial intelligence", "chatbot", "الذكاء الاصطناعي"], sensitive: false },
  { id: 3, slug: "world", parentId: null, keywords: ["world"], sensitive: false },
  { id: 4, slug: "global-conflicts", parentId: 3, keywords: ["airstrike", "ceasefire", "guerre"], sensitive: true },
];
test("classification picks parent + subcategory and flags sensitive topics", () => {
  const r = classify({ title: "New chatbot built on artificial intelligence launches", excerpt: "A software company released it." }, cats);
  assert.equal(r.primaryParentId, 1);
  assert.equal(r.primaryChildId, 2);
  assert.ok(r.confidence > 0.4);
  const w = classify({ title: "Airstrike rocks city as ceasefire talks stall" }, cats);
  assert.equal(w.primaryParentId, 3);
  assert.equal(w.sensitive, true);
  assert.equal(classify({ title: "الذكاء الاصطناعي يغير العالم" }, cats).primaryChildId, 2);
});
test("entity extraction finds countries, orgs, technologies", () => {
  const e = extractEntities("NATO chief meets Ukraine president in Kyiv", "Talks about AI drones and France");
  assert.ok(e.countries.includes("UA") && e.countries.includes("FR"));
  assert.ok(e.organizations.includes("NATO"));
});

test("duplicate detection: same title yes, same event different wording no", () => {
  const t = new Date("2025-01-01T10:00:00Z");
  const a = { title: "Earthquake strikes northern Japan, dozens injured", publishedAt: t, sourceId: 1 };
  assert.ok(compareForDuplicate(a, { ...a, title: "Earthquake strikes northern Japan, dozens injured - Reuters", sourceId: 2 }).duplicate);
  assert.ok(!compareForDuplicate(a, { title: "Japan quake: rescuers search rubble after strong tremor", publishedAt: t, sourceId: 2 }).duplicate);
  assert.ok(!compareForDuplicate(a, { ...a, publishedAt: new Date("2025-01-10T10:00:00Z"), sourceId: 2 }).duplicate);
});
test("clustering merges same event but never unrelated stories", () => {
  const t = new Date("2025-01-01T10:00:00Z");
  const ev = { keywords: clusterTokens("Israel strikes Gaza hospital killing dozens"), entityKeys: [], firstSeenAt: t, lastUpdatedAt: t };
  const same = { tokens: clusterTokens("Gaza hospital hit by Israeli strike, dozens killed"), entityKeys: [], publishedAt: new Date(t.getTime() + 3600e3), country: null };
  const other = { tokens: clusterTokens("Israel parliament votes on budget after Gaza ceasefire talks"), entityKeys: [], publishedAt: new Date(t.getTime() + 3600e3), country: null };
  assert.ok(clusterScore(same, ev) > 0.4);
  assert.equal(clusterScore(other, ev), 0);
  assert.equal(clusterScore({ ...same, publishedAt: new Date(t.getTime() + 400 * 3600e3) }, ev), 0);
  assert.ok(entityKeys({ organizations: ["NATO"], people: [], technologies: [] }).includes("nato"));
});

test("AI output fact checks reject invented numbers and quotes", () => {
  const src = "Floods killed 12 people in the region. Officials said rescue continues.";
  assert.ok(checkSummaryFacts("Floods killed 12 people; rescue continues, officials said.", src).ok);
  assert.ok(!checkSummaryFacts("Floods killed 40 people in the region, officials said.", src).ok);
  assert.ok(!checkSummaryFacts('The mayor said "we will rebuild everything soon" after floods hit.', src).ok);
});
test("translation checks: empty, lost numbers, untranslated", () => {
  assert.ok(!checkTranslation("12 killed in floods", "").ok);
  assert.ok(!checkTranslation("12 killed in floods", "قتلى في الفيضانات").ok);
  assert.ok(checkTranslation("12 killed in floods", "12 قتيلاً في الفيضانات").ok);
  assert.ok(!checkTranslation("Government announces new budget plan", "Government announces new budget plan").ok);
});
test("extractive summary never invents text and skips headline repeats", () => {
  assert.equal(summarizeExtractive("Big storm hits coast", "Big storm hits coast"), null);
  const s = summarizeExtractive("Storm", "A powerful storm hit the coast on Monday. Thousands lost power. Officials urge caution while crews work.");
  assert.ok(s && "A powerful storm hit the coast on Monday. Thousands lost power. Officials urge caution while crews work.".startsWith(s.replace(/…$/, "")));
});

const S = { publish_threshold: 0.6, confidence_threshold: 0.25, auto_publish: true, sensitive_requires_review: true };
const base = { title: "A valid headline here", url: "https://x.com/a", hasExcerpt: true, dateDefaulted: false, classificationConfidence: 0.6, sourceReliability: "medium", sensitive: false, duplicate: false, corroboratingPublishers: 0, attribution: true };
test("publication decisions", () => {
  assert.equal(validateForPublication(base, S).decision, "published");
  assert.equal(validateForPublication({ ...base, sensitive: true }, S).decision, "pending_review");
  assert.equal(validateForPublication({ ...base, duplicate: true }, S).decision, "duplicate");
  assert.equal(validateForPublication({ ...base, sourceReliability: "low", hasExcerpt: false }, S).decision, "pending_review");
  assert.equal(validateForPublication({ ...base, sourceReliability: "low", hasExcerpt: false, corroboratingPublishers: 2 }, S).decision, "published");
  assert.equal(validateForPublication(base, { ...S, auto_publish: false }).decision, "pending_review");
});

test("URL safety: SSRF blocking, canonicalisation, open-redirect guard", () => {
  for (const bad of ["http://localhost/x", "http://127.0.0.1/", "http://10.0.0.5/", "http://169.254.169.254/latest", "http://[::1]/", "file:///etc/passwd", "ftp://example.com/x", "http://user:pw@example.com/", "https://example.com:8443/x", "http://intranet/x"]) {
    assert.equal(validateExternalUrl(bad).ok, false, bad);
  }
  assert.equal(validateExternalUrl("https://www.bbc.com/news").ok, true);
  assert.equal(canonicalizeUrl("HTTPS://Example.com:443/a/?utm_source=x&b=1#frag"), "https://example.com/a?b=1");
  assert.equal(safeRedirectPath("//evil.com", "/en/admin"), "/en/admin");
  assert.equal(safeRedirectPath("https://evil.com", "/en/admin"), "/en/admin");
  assert.equal(safeRedirectPath("/en/admin/jobs", "/x"), "/en/admin/jobs");
});
test("text helpers", () => {
  assert.equal(stripHtml("<p>Hi &amp; <b>bye</b></p><script>x()</script>"), "Hi & bye");
  assert.equal(normalizeTitle("Quake hits coast - Reuters"), normalizeTitle("Quake hits coast"));
});
test("password hashing", async () => {
  const h = await hashPassword("Correct-Horse-9");
  assert.ok(await verifyPassword("Correct-Horse-9", h));
  assert.ok(!(await verifyPassword("wrong", h)));
  assert.ok(passwordProblems("short") !== null);
  assert.equal(passwordProblems("Str0ngPassw0rdX"), null);
});
