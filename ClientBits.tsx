"use client";
import { Check, Link2 } from "lucide-react";
import { useEffect, useState } from "react";

export function SwRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  return null;
}

/** Remembers the last categories a reader opened (browser cookie only) to power "Recommended for you". */
export function InterestTracker({ slug }: { slug: string }) {
  useEffect(() => {
    try {
      const m = document.cookie.match(/(?:^|; )wp_interest=([^;]*)/);
      const cur: string[] = m ? JSON.parse(decodeURIComponent(m[1])) : [];
      const next = [slug, ...cur.filter((s) => s !== slug)].slice(0, 5);
      document.cookie = `wp_interest=${encodeURIComponent(JSON.stringify(next))}; path=/; max-age=2592000; SameSite=Lax`;
    } catch {}
  }, [slug]);
  return null;
}

export function ShareButtons({ url, title, labels }: { url: string; title: string; labels: { share: string; copyLink: string; linkCopied: string } }) {
  const [copied, setCopied] = useState(false);
  const u = encodeURIComponent(url);
  const t = encodeURIComponent(title);
  const links = [
    ["X", `https://twitter.com/intent/tweet?url=${u}&text=${t}`],
    ["Facebook", `https://www.facebook.com/sharer/sharer.php?u=${u}`],
    ["LinkedIn", `https://www.linkedin.com/sharing/share-offsite/?url=${u}`],
    ["WhatsApp", `https://wa.me/?text=${t}%20${u}`],
    ["Email", `mailto:?subject=${t}&body=${u}`],
  ];
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label={labels.share}>
      <span className="text-sm font-medium text-muted">{labels.share}</span>
      {links.map(([n, href]) => (
        <a key={n} className="btn" href={href} target="_blank" rel="noopener noreferrer">
          {n}
        </a>
      ))}
      <button
        type="button"
        className="btn"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {}
        }}
      >
        {copied ? <Check size={14} aria-hidden /> : <Link2 size={14} aria-hidden />}
        {copied ? labels.linkCopied : labels.copyLink}
      </button>
    </div>
  );
}
