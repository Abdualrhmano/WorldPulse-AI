import { LOCALES, SITE_URL } from "@/config/app";

/** Canonical + hreflang alternates for a locale-less path such as "/technology". */
export function alternatesFor(path: string, locale: string) {
  const clean = path === "/" ? "" : path;
  return {
    canonical: `${SITE_URL}/${locale}${clean}`,
    languages: {
      ...Object.fromEntries(LOCALES.map((l) => [l, `${SITE_URL}/${l}${clean}`])),
      "x-default": `${SITE_URL}/en${clean}`,
    },
  };
}
