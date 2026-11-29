import { INTL_TAG } from "@/config/app";

/** Always rendered in UTC so server and client output agree and original timestamps are preserved. */
export function formatDateTime(d: Date, locale: string): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale] ?? "en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(d) + " UTC";
}
export function formatDate(d: Date, locale: string): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale] ?? "en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(d);
}
export function timeAgo(d: Date, locale: string): string {
  const mins = Math.round((Date.now() - d.getTime()) / 60000);
  const rtf = new Intl.RelativeTimeFormat(INTL_TAG[locale] ?? "en", { numeric: "auto" });
  if (mins < 60) return rtf.format(-Math.max(1, mins), "minute");
  if (mins < 60 * 24) return rtf.format(-Math.round(mins / 60), "hour");
  return rtf.format(-Math.round(mins / 1440), "day");
}
