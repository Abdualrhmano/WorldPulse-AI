import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/config/app";
import { getDict } from "@/i18n/dictionaries";
import { resolveCategory } from "@/server/repositories/news";
import { ListPage } from "@/components/news/ListPage";
import { alternatesFor } from "@/utils/seo";

type P = { params: Promise<{ locale: string; category: string; sub: string }>; searchParams: Promise<{ page?: string; mine?: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { locale, category, sub } = await params;
  if (!isLocale(locale)) return {};
  const c = await resolveCategory(category, sub, locale);
  if (!c?.sub) return {};
  return { title: `${c.sub.name} – ${c.parent.name}`, alternates: alternatesFor(`/${category}/${sub}`, locale) };
}

export default async function SubCategoryPage({ params, searchParams }: P) {
  const { locale, category, sub } = await params;
  const sp = await searchParams;
  if (!isLocale(locale)) notFound();
  const c = await resolveCategory(category, sub, locale);
  if (!c?.sub) notFound();
  const d = getDict(locale);
  return (
    <ListPage
      title={c.sub.name}
      opts={{ categoryId: c.sub.id }}
      basePath={`/${locale}/${category}/${sub}`}
      page={Math.max(1, Number(sp.page) || 1)}
      mine={sp.mine === "1"}
      d={d}
      locale={locale}
      chips={c.parent.children.map((s) => ({ href: `/${locale}/${category}/${s.slug}`, label: s.name, active: s.id === c.sub!.id }))}
      breadcrumb={
        <nav className="mb-2 text-xs text-muted">
          <Link href={`/${locale}`} className="hover:underline">{d.home}</Link> / <Link href={`/${locale}/${category}`} className="hover:underline">{c.parent.name}</Link> / {c.sub.name}
        </nav>
      }
    />
  );
}
