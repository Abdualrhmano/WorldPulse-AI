// Manual end-to-end smoke run: seed -> collect -> process -> translate -> trends. Usage: npx tsx --env-file=.env scripts/smoke.ts
import { ensureSeed } from "@/server/services/seed";
import { runCycle } from "@/server/services/cycle";
import { db, pool } from "@/db";
import { articles } from "@/db/schema";
import { sql } from "drizzle-orm";

async function main() {
  await ensureSeed();
  const t0 = Date.now();
  const r = await runCycle("manual", { forceCollect: true });
  console.log(JSON.stringify(r, null, 1), `${Date.now() - t0}ms`);
  const rows = await db.select({ status: articles.status, n: sql<number>`count(*)::int` }).from(articles).groupBy(articles.status);
  console.log(rows);
  await pool.end();
}
main().catch((e) => { console.error(e); process.exit(1); });
