"use client";
import { Languages } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LANGUAGE_NAMES, LOCALES } from "@/config/app";

/** Switches the first URL segment; the rest of the path (and thus the article/category) is preserved. */
export function LanguageSwitcher({ locale, label }: { locale: string; label: string }) {
  const pathname = usePathname() || `/${locale}`;
  const rest = pathname.split("/").slice(2).join("/");
  return (
    <div className="flex items-center gap-1" role="group" aria-label={label}>
      <Languages size={16} className="text-muted" aria-hidden />
      {LOCALES.map((l) => (
        <Link
          key={l}
          href={`/${l}${rest ? "/" + rest : ""}`}
          hrefLang={l}
          lang={l}
          aria-current={l === locale ? "true" : undefined}
          className={`rounded-md px-1.5 py-1 text-xs font-semibold ${l === locale ? "bg-accent text-accent-fg" : "text-muted hover:bg-soft"}`}
        >
          {LANGUAGE_NAMES[l]}
        </Link>
      ))}
    </div>
  );
}
