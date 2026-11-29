// Database-backed tests. Run: npx tsx --env-file=.env --test tests/integration.test.ts
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { articleTranslations, articles, sources } from "@/db/schema";
import { aiStatus, nextUtcMidnight } from "@/server/services/usage";
import { getRaw, setRaw } from "@/server/services/settings";
import { runTranslations } from "@/modules/translation/translate";
import { AiUnavailableError, aiChat } from "@/modules/ai/workers-ai";

after(async () => {
  await pool.end();
});

test("duplicate prevention: same canonical URL is stored once (unique index)", async () => {
  const [src] = await db.insert(sources).values({ key: "test-src-" + Date.now(), name: "Test", feedUrl: "https://test.invalid/" + Date.now(), websiteUrl: "https://test.invalid/" }).returning();
  const row = { sourceId: src.id, slug: "t-" + Date.now(), url: "https://test.invalid/a", canonicalUrl: "https://test.invalid/a" + Date.now(), title: "Integration test headline", titleNorm: "integration test headline", publishedAt: new Date() };
  const a = await db.insert(articles).values(row).onConflictDoNothing().returning({ id: articles.id });
  const b = await db.insert(articles).values({ ...row, slug: row.slug + "2" }).onConflictDoNothing().returning({ id: articles.id });
  assert.equal(a.length, 1);
  assert.equal(b.length, 0);
  await db.delete(sources).where(eq(sources.id, src.id)); // cascades: data integrity via FK
  const left = await db.select({ n: sql<number>`count(*)::int` }).from(articles).where(eq(articles.id, a[0].id));
  assert.equal(left[0].n, 0);
});

test("AI quota exhaustion: AI refuses calls, translation queue is preserved, nothing throws", async () => {
  const prev = await getRaw<string | null>("ai_paused_until", null);
  const env = { id: process.env.CF_ACCOUNT_ID, tok: process.env.CF_API_TOKEN };
  process.env.CF_ACCOUNT_ID = "test";
  process.env.CF_API_TOKEN = "test";
  try {
    await setRaw("ai_paused_until", nextUtcMidnight().toISOString());
    const st = await aiStatus();
    assert.equal(st.available, false);
    assert.equal(st.paused, true);
    await assert.rejects(() => aiChat("s", "u"), AiUnavailableError);
    const before = await db.select({ n: sql<number>`count(*)::int` }).from(articleTranslations).where(eq(articleTranslations.status, "pending"));
    const rep = await runTranslations(5);
    assert.equal(rep.paused, true);
    assert.equal(rep.attempted, 0);
    const after = await db.select({ n: sql<number>`count(*)::int` }).from(articleTranslations).where(eq(articleTranslations.status, "pending"));
    assert.equal(after[0].n, before[0].n);
  } finally {
    await setRaw("ai_paused_until", prev);
    if (env.id === undefined) delete process.env.CF_ACCOUNT_ID; else process.env.CF_ACCOUNT_ID = env.id;
    if (env.tok === undefined) delete process.env.CF_API_TOKEN; else process.env.CF_API_TOKEN = env.tok;
  }
});

test("without credentials AI is reported as heuristic mode (no paid fallback)", async () => {
  if (process.env.CF_ACCOUNT_ID) return;
  const st = await aiStatus();
  assert.equal(st.configured, false);
  assert.equal(st.available, false);
});
