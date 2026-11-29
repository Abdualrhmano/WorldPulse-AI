/** URL validation and canonicalisation. Pure (no DNS) – DNS-level SSRF checks live in modules/collection/safe-fetch.ts */

const TRACKING = /^(utm_|fbclid|gclid|mc_|ref$|ref_|cmpid|ocid|at_|xtor|source$|dicbo)/i;

export function canonicalizeUrl(raw: string): string {
  const u = new URL(raw.trim());
  u.hash = "";
  u.hostname = u.hostname.toLowerCase();
  if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = "";
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
  u.searchParams.sort();
  if (u.pathname.length > 1 && u.pathname.endsWith("/")) u.pathname = u.pathname.replace(/\/+$/, "");
  return u.toString();
}

const PRIVATE_V4 = [
  /^0\./, /^10\./, /^127\./, /^169\.254\./, /^172\.(1[6-9]|2\d|3[01])\./, /^192\.168\./, /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./,
  /^192\.0\.0\./, /^198\.1[89]\./, /^22[4-9]\./, /^2[3-5]\d\./,
];

export function isPrivateIp(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v.includes(":")) {
    if (v === "::1" || v === "::" || v.startsWith("fe80") || v.startsWith("fc") || v.startsWith("fd")) return true;
    const mapped = v.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return mapped ? isPrivateIp(mapped[1]) : false;
  }
  return PRIVATE_V4.some((r) => r.test(v));
}

/**
 * Validate that a URL is an approved external http(s) target.
 * Rejects credentials, non-standard ports, localhost / internal names and literal private IPs.
 */
export function validateExternalUrl(raw: string): { ok: true; url: URL } | { ok: false; reason: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, reason: "Invalid URL" };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, reason: "Only http(s) URLs are allowed" };
  if (u.username || u.password) return { ok: false, reason: "Credentials in URL are not allowed" };
  if (u.port && !["80", "443"].includes(u.port)) return { ok: false, reason: "Non-standard port" };
  const h = u.hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal") || !h.includes("."))
    if (!h.includes(":")) return { ok: false, reason: "Internal hostname" };
  const bare = h.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$/.test(bare) || bare.includes(":")) {
    if (isPrivateIp(bare)) return { ok: false, reason: "Private address" };
  }
  return { ok: true, url: u };
}

/** Only allow same-site relative redirects (prevents open redirects after login). */
export function safeRedirectPath(p: string | null | undefined, fallback: string): string {
  if (!p || !p.startsWith("/") || p.startsWith("//") || p.includes("\\") || /[\r\n]/.test(p)) return fallback;
  return p;
}
