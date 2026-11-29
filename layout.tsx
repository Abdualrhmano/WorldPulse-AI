import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isLocale } from "@/config/app";
import { getDict } from "@/i18n/dictionaries";
import { Header } from "@/components/navigation/Header";

export default async function SiteLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const d = getDict(locale);
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-surface focus:p-3">
        {d.skipToContent}
      </a>
      <Header locale={locale} />
      <main id="main" className="mx-auto max-w-7xl px-4 pb-16 pt-6">
        {children}
      </main>
      <footer className="border-t border-line bg-surface">
        <div className="mx-auto grid max-w-7xl gap-4 px-4 py-8 text-sm text-muted md:grid-cols-[2fr_1fr]">
          <div>
            <p className="font-serif text-lg font-bold text-fg">WorldPulse AI</p>
            <p className="mt-1 max-w-xl">{d.footerAbout}</p>
            <p className="mt-2">{d.aiNote}</p>
          </div>
          <div className="flex flex-col gap-1 md:items-end">
            <Link href={`/${locale}/trending`} className="hover:underline">{d.trending}</Link>
            <Link href={`/${locale}/latest`} className="hover:underline">{d.latest}</Link>
            <Link href={`/${locale}/search`} className="hover:underline">{d.search}</Link>
            <Link href={`/${locale}/admin`} className="hover:underline">{d.admin}</Link>
            <p className="mt-2 text-xs">{d.footerFree}</p>
          </div>
        </div>
      </footer>
    </>
  );
}
