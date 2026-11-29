import type { MetadataRoute } from "next";
import { LOCALES, SITE_URL } from "@/config/app";
import { getCategoryTree, sitemapEntries } from "@/server/repositories/news";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const alt = (path: string) => ({ languages: Object.fromEntries(LOCALES.map((l) => [l, `${SITE_URL}/${l}${path}`])) });
  const out: MetadataRoute.Sitemap = [];
  const staticPaths = ["", "/latest", "/trending"];
  let tree: Awaited<ReturnType<typeof getCategoryTree>> = [];
  let arts: Awaited<ReturnType<typeof sitemapEntries>> = [];
  try {
    tree = await getCategoryTree("en");
    arts = await sitemapEntries();
  } catch {
    /* database unavailable: still serve static entries */
  }
  const paths = [...staticPaths, ...tree.flatMap((c) => [`/${c.slug}`, ...c.children.map((s) => `/${c.slug}/${s.slug}`)])];
  for (const p of paths) for (const l of LOCALES) out.push({ url: `${SITE_URL}/${l}${p}`, changeFrequency: "hourly", priority: p === "" ? 1 : 0.7, alternates: alt(p) });
  for (const a of arts) for (const l of LOCALES) out.push({ url: `${SITE_URL}/${l}/article/${a.slug}`, lastModified: a.processedAt ?? a.publishedAt, changeFrequency: "daily", priority: 0.5, alternates: alt(`/article/${a.slug}`) });
  return out;
}
