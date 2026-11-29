/**
 * Algorithmic trend detection (a signal – NOT a measurement of public opinion).
 *
 * For every topic (organisation, technology, country) linked to published articles:
 *   events24 / events48  = distinct clustered events in the last 24 h / previous 24 h
 *   publishers24         = distinct independent publishers in the last 24 h
 *   growth               = clamp((events24 + 1) / (eventsPrev + 1), 0.5, 3)
 *   score                = (0.6 * publishers24 + 0.4 * events24) * growth
 * Counting distinct events and publishers (not raw article counts) stops syndicated duplicates from
 * inflating a topic. Topics with fewer than 2 independent publishers get score 0.
 */
import { sql } from "drizzle-orm";
import { db } from "@/db";

export async function recomputeTrends(): Promise<{ topics: number; eventsRemoved: number }> {
  const res = await db.execute(sql`
    select t.id,
      count(distinct case when a.published_at >= now() - interval '24 hours' then ea.event_id end)::int as ev24,
      count(distinct case when a.published_at >= now() - interval '24 hours' then a.source_id end)::int as pub24,
      count(distinct case when a.published_at < now() - interval '24 hours' and a.published_at >= now() - interval '48 hours' then ea.event_id end)::int as evprev,
      count(distinct a.id)::int as total,
      count(distinct a.source_id)::int as pubtotal
    from topics t
    join article_topics at on at.topic_id = t.id
    join articles a on a.id = at.article_id and a.status = 'published'
    left join event_articles ea on ea.article_id = a.id
    group by t.id`);
  const rows = res.rows as { id: number; ev24: number; pub24: number; evprev: number; total: number; pubtotal: number }[];
  await db.transaction(async (tx) => {
    await tx.execute(sql`update topics set trend_score = 0, article_count = 0, publisher_count = 0`);
    for (const r of rows) {
      const growth = Math.min(3, Math.max(0.5, (r.ev24 + 1) / (r.evprev + 1)));
      const score = r.pub24 >= 2 ? (0.6 * r.pub24 + 0.4 * r.ev24) * growth : 0;
      await tx.execute(sql`update topics set trend_score = ${Math.round(score * 100) / 100}, article_count = ${r.total}, publisher_count = ${r.pubtotal}, trend_updated_at = now() where id = ${r.id}`);
    }
    // Shared overview = summary of the earliest published member that has one (provenance kept on the event page).
    await tx.execute(sql`
      update events e set overview = s.summary
      from (select distinct on (ea.event_id) ea.event_id, a.summary
            from event_articles ea join articles a on a.id = ea.article_id
            where a.status = 'published' and a.summary is not null
            order by ea.event_id, a.published_at asc) s
      where s.event_id = e.id and e.last_updated_at > now() - interval '3 days'`);
  });
  const del = await db.execute(sql`delete from events e where not exists (select 1 from event_articles ea where ea.event_id = e.id) returning e.id`);
  return { topics: rows.length, eventsRemoved: del.rows.length };
}
