import { Activity, Search } from "lucide-react";
import Link from "next/link";
import { NAV_CATEGORY_SLUGS, type Locale } from "@/config/app";
import { getDict } from "@/i18n/dictionaries";
import { getCategoryTree } from "@/server/repositories/news";
import { ThemeToggle } from "@/components/shared/ThemeToggle";
import { LanguageSwitcher } from "./LanguageSwitcher";
import { MobileMenu } from "./MobileMenu";

export async function Header({ locale }: { locale: Locale }) {
  const d = getDict(locale);
  const tree = await getCategoryTree(locale);
  const links = [
    { href: `/${locale}`, label: d.home },
    ...NAV_CATEGORY_SLUGS.map((s) => tree.find((c) => c.slug === s)).filter((c) => !!c).map((c) => ({ href: `/${locale}/${c!.slug}`, label: c!.name })),
    { href: `/${locale}/latest`, label: d.latest },
    { href: `/${locale}/trending`, label: d.trending },
  ];
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/95 backdrop-blur">
      <div className="relative mx-auto flex max-w-7xl items-center gap-3 px-4 py-2.5">
        <Link href={`/${locale}`} className="flex items-center gap-2 font-serif text-xl font-bold tracking-tight">
          <span className="grid size-8 place-items-center rounded-lg bg-accent text-accent-fg">
            <Activity size={18} aria-hidden />
          </span>
          <span>
            WorldPulse<span className="text-accent"> AI</span>
          </span>
        </Link>
        <form action={`/${locale}/search`} role="search" className="relative ms-auto hidden max-w-sm flex-1 md:block">
          <Search size={15} className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
          <input name="q" type="search" className="input !ps-9" placeholder={d.searchPlaceholder} aria-label={d.search} />
        </form>
        <div className="ms-auto flex items-center gap-2 md:ms-0">
          <div className="hidden sm:block">
            <LanguageSwitcher locale={locale} label={d.language} />
          </div>
          <ThemeToggle label={d.theme} />
          <MobileMenu links={links} locale={locale} labels={{ menu: d.menu, close: d.close, search: d.search, searchPlaceholder: d.searchPlaceholder }} />
        </div>
      </div>
      <div className="border-t border-line sm:hidden">
        <div className="mx-auto flex max-w-7xl justify-center px-4 py-1.5">
          <LanguageSwitcher locale={locale} label={d.language} />
        </div>
      </div>
      <nav aria-label="Primary" className="hidden border-t border-line lg:block">
        <ul className="mx-auto flex max-w-7xl gap-1 overflow-x-auto px-4 py-1 scroll-hide">
          {links.map((l) => (
            <li key={l.href}>
              <Link href={l.href} className="block whitespace-nowrap rounded-md px-3 py-1.5 text-sm font-medium text-muted hover:bg-soft hover:text-fg">
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}
