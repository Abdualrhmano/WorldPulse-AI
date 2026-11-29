import Link from "next/link";
import { Flame } from "lucide-react";
import type { Dict } from "@/i18n/dictionaries";
import type { getTrending } from "@/server/repositories/news";
import { formatDateTime } from "@/components/shared/format";

type Trend = Awaited<ReturnType<typeof getTrending>>[number];

export function TrendingTopics({ items, locale, d, detailed = false }: { items: Trend[]; locale: string; d: Dict; detailed?: boolean }) {
  if (items.length === 0) return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{d.noArticles}</p>;
  return (
    <>
      <ol className={`grid gap-3 ${detailed ? "md:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-4"}`}>
        {items.map((t, i) => (
          <li key={t.id} className="card p-4">
            <div className="flex items-start gap-3">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-soft text-xs font-bold">{i + 1}</span>
              <div className="min-w-0">
                <h3 className="flex items-center gap-1.5 font-serif text-lg font-bold">
                  <Flame size={15} className="text-accent" aria-hidden /> {t.name}
                </h3>
                <p className="text-xs text-muted">
                  {t.category ? `${t.category} · ` : ""}
                  {t.publishers} {d.publishers} · {t.reports} {d.reports}
                </p>
                {detailed && (
                  <p className="mt-1 text-xs text-muted">
                    {d.firstDetected}: {formatDateTime(t.firstSeenAt, locale)} · {d.lastUpdate}: {formatDateTime(t.lastSeenAt, locale)}
                  </p>
                )}
                <ul className="mt-2 space-y-1">
                  {t.related.slice(0, detailed ? 3 : 2).map((r) => (
                    <li key={r.id} className="text-sm leading-snug">
                      <Link className="hover:underline" href={`/${locale}/article/${r.slug}`}>
                        {r.title}
                      </Link>
                      <span className="text-xs text-muted"> — {r.source}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </li>
        ))}
      </ol>
      <p className="mt-2 text-xs text-muted">{d.trendNote}</p>
    </>
  );
}
