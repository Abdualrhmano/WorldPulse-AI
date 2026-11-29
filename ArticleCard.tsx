import Link from "next/link";
import { Languages, Layers } from "lucide-react";
import { dirOf, LANGUAGE_NAMES } from "@/config/app";
import type { Dict } from "@/i18n/dictionaries";
import type { Card } from "@/server/repositories/news";
import { formatDateTime } from "@/components/shared/format";

export function ArticleCard({ card, locale, d, variant = "default" }: { card: Card; locale: string; d: Dict; variant?: "lead" | "default" | "compact" }) {
  const shownLang = card.translated ? locale : card.language;
  const dir = dirOf(shownLang);
  const href = `/${locale}/article/${card.slug}`;
  const title = (
    <Link href={href} className="after:absolute after:inset-0 hover:underline">
      <span lang={shownLang} dir={dir}>
        {card.title}
      </span>
    </Link>
  );
  return (
    <article className={`card relative flex flex-col gap-2 ${variant === "lead" ? "p-6 sm:p-7" : variant === "compact" ? "p-3.5" : "p-4"}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {card.category && <span className="kicker">{card.category.name}</span>}
        {card.sensitive && <span className="chip">{d.developing.split("–")[0].trim()}</span>}
      </div>
      <h3 className={`font-serif font-bold leading-snug ${variant === "lead" ? "text-2xl sm:text-3xl" : variant === "compact" ? "text-[0.98rem]" : "text-lg"}`}>{title}</h3>
      {variant !== "compact" && card.summary && (
        <p className={`text-muted ${variant === "lead" ? "text-base" : "line-clamp-3 text-sm"}`} lang={shownLang} dir={dir}>
          {card.summary}
        </p>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-muted">
        <span className="font-semibold text-fg">{card.source.name}</span>
        <time dateTime={card.publishedAt.toISOString()}>{formatDateTime(card.publishedAt, locale)}</time>
        {card.publisherCount > 1 && (
          <span className="chip !py-0">
            <Layers size={12} aria-hidden /> {card.publisherCount} {d.publishers}
          </span>
        )}
        {shownLang !== locale && (
          <span className="chip !py-0" title={d.showingOriginal}>
            <Languages size={12} aria-hidden /> {LANGUAGE_NAMES[shownLang] ?? shownLang.toUpperCase()}
          </span>
        )}
        {card.translated && <span className="chip !py-0">{d.translatedByAI}</span>}
      </div>
    </article>
  );
}

export function Section({ title, href, viewAll, note, children }: { title: string; href?: string; viewAll?: string; note?: string; children: React.ReactNode }) {
  return (
    <section className="mt-10" aria-label={title}>
      <div className="mb-3 flex items-end justify-between gap-3 border-b-2 border-fg pb-2">
        <div>
          <h2 className="font-serif text-2xl font-bold">{title}</h2>
          {note && <p className="text-xs text-muted">{note}</p>}
        </div>
        {href && (
          <Link href={href} className="text-sm font-semibold text-accent hover:underline">
            {viewAll} →
          </Link>
        )}
      </div>
      {children}
    </section>
  );
}

export function Pagination({ basePath, page, hasNext, d, params }: { basePath: string; page: number; hasNext: boolean; d: Dict; params?: Record<string, string | undefined> }) {
  const mk = (p: number) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params ?? {})) if (v) sp.set(k, v);
    if (p > 1) sp.set("page", String(p));
    const qs = sp.toString();
    return qs ? `${basePath}?${qs}` : basePath;
  };
  if (page <= 1 && !hasNext) return null;
  return (
    <nav className="mt-8 flex items-center justify-between" aria-label="Pagination">
      {page > 1 ? (
        <Link className="btn" href={mk(page - 1)} rel="prev">
          ← {d.previous}
        </Link>
      ) : (
        <span />
      )}
      <span className="text-sm text-muted">
        {d.page} {page}
      </span>
      {hasNext ? (
        <Link className="btn" href={mk(page + 1)} rel="next">
          {d.next} →
        </Link>
      ) : (
        <span />
      )}
    </nav>
  );
}

export function CardGrid({ items, locale, d, cols = 3 }: { items: Card[]; locale: string; d: Dict; cols?: 2 | 3 | 4 }) {
  if (items.length === 0) return <p className="rounded-xl border border-dashed border-line p-6 text-center text-sm text-muted">{d.noArticles}</p>;
  const c = cols === 4 ? "sm:grid-cols-2 lg:grid-cols-4" : cols === 2 ? "sm:grid-cols-2" : "sm:grid-cols-2 lg:grid-cols-3";
  return (
    <div className={`grid gap-4 ${c}`}>
      {items.map((it) => (
        <ArticleCard key={it.id} card={it} locale={locale} d={d} />
      ))}
    </div>
  );
}
