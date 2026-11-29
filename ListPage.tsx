import Link from "next/link";
import type { ReactNode } from "react";
import type { Dict } from "@/i18n/dictionaries";
import { listArticles, type ListOpts } from "@/server/repositories/news";
import { CardGrid, Pagination } from "./ArticleCard";

/** Shared paginated list used by category, country, region and latest pages. */
export async function ListPage({
  title, subtitle, breadcrumb, chips, opts, basePath, page, mine, d, locale,
}: {
  title: string; subtitle?: string; breadcrumb?: ReactNode; chips?: { href: string; label: string; active?: boolean }[];
  opts: Omit<ListOpts, "locale" | "page" | "onlyLocale">; basePath: string; page: number; mine: boolean; d: Dict; locale: string;
}) {
  const { items, hasNext } = await listArticles({ ...opts, locale, page, limit: 18, grouped: true, onlyLocale: mine });
  return (
    <>
      {breadcrumb}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3 border-b-2 border-fg pb-3">
        <div>
          <h1 className="font-serif text-3xl font-bold sm:text-4xl">{title}</h1>
          {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        </div>
        <Link href={mine ? basePath : `${basePath}?mine=1`} className={`btn ${mine ? "btn-primary" : ""}`} aria-pressed={mine}>
          {d.onlyMyLanguage}
        </Link>
      </header>
      {chips && chips.length > 0 && (
        <nav className="mb-5 flex flex-wrap gap-2" aria-label={d.subcategories}>
          {chips.map((c) => (
            <Link key={c.href} href={c.href} className={`chip !text-sm ${c.active ? "!border-accent !text-accent" : "hover:bg-soft"}`}>
              {c.label}
            </Link>
          ))}
        </nav>
      )}
      <CardGrid items={items} locale={locale} d={d} />
      <Pagination basePath={basePath} page={page} hasNext={hasNext} d={d} params={{ mine: mine ? "1" : undefined }} />
    </>
  );
}
