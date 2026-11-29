"use client";
import { Menu, Search, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

export function MobileMenu({ links, locale, labels }: { links: { href: string; label: string }[]; locale: string; labels: { menu: string; close: string; search: string; searchPlaceholder: string } }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="lg:hidden">
      <button type="button" className="btn !px-2.5" aria-expanded={open} aria-controls="mobile-nav" aria-label={open ? labels.close : labels.menu} onClick={() => setOpen(!open)}>
        {open ? <X size={18} aria-hidden /> : <Menu size={18} aria-hidden />}
      </button>
      {open && (
        <div id="mobile-nav" className="absolute inset-x-0 top-full z-40 max-h-[80vh] overflow-y-auto border-b border-line bg-surface p-4 shadow-lg">
          <form action={`/${locale}/search`} role="search" className="mb-3 flex gap-2">
            <input name="q" type="search" className="input" placeholder={labels.searchPlaceholder} aria-label={labels.search} />
            <button className="btn btn-primary" aria-label={labels.search}>
              <Search size={16} aria-hidden />
            </button>
          </form>
          <nav aria-label="Mobile" className="grid grid-cols-2 gap-1">
            {links.map((l) => (
              <Link key={l.href} href={l.href} onClick={() => setOpen(false)} className="rounded-lg px-3 py-2.5 text-[0.95rem] font-medium hover:bg-soft">
                {l.label}
              </Link>
            ))}
          </nav>
        </div>
      )}
    </div>
  );
}
