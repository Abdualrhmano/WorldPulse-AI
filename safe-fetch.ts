/**
 * SSRF-hardened fetch for feeds and robots.txt.
 *  - only http(s) to public hosts (literal-IP and DNS-resolved private addresses are refused)
 *  - manual redirect following, re-validating every hop (max 3)
 *  - request timeout and response size cap
 *  - robots.txt is consulted (cached 6 h per origin) before fetching non-feed pages
 * Note: DNS is resolved before connecting; a hostile DNS server could still rebind between the check
 * and the connection. On Cloudflare Workers this class of attack does not apply (no private network).
 */
import { lookup } from "node:dns/promises";
import { USER_AGENT } from "@/config/app";
import { isPrivateIp, validateExternalUrl } from "@/utils/url";

export class FetchError extends Error {
  constructor(message: string, readonly retryable = true) {
    super(message);
  }
}

async function assertPublicHost(u: URL): Promise<void> {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^[\d.]+$/.test(host) || host.includes(":")) {
    if (isPrivateIp(host)) throw new FetchError("Blocked private address", false);
    return;
  }
  const addrs = await lookup(host, { all: true }).catch(() => {
    throw new FetchError("DNS lookup failed");
  });
  if (addrs.length === 0 || addrs.some((a) => isPrivateIp(a.address))) throw new FetchError("Blocked: host resolves to a private address", false);
}

export async function safeFetch(
  url: string,
  opts: { timeoutMs?: number; maxBytes?: number; accept?: string } = {},
): Promise<{ text: string; finalUrl: string; contentType: string }> {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const maxBytes = opts.maxBytes ?? 3_000_000;
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    const v = validateExternalUrl(current);
    if (!v.ok) throw new FetchError(v.reason, false);
    await assertPublicHost(v.url);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(v.url, {
        redirect: "manual",
        signal: ctrl.signal,
        headers: { "User-Agent": USER_AGENT, Accept: opts.accept ?? "application/rss+xml, application/atom+xml, application/xml, text/xml, application/json;q=0.9, */*;q=0.5" },
      });
      if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
        current = new URL(res.headers.get("location")!, v.url).toString();
        continue;
      }
      if (res.status === 429 || res.status >= 500) throw new FetchError(`HTTP ${res.status}`);
      if (!res.ok) throw new FetchError(`HTTP ${res.status}`, res.status === 408);
      const reader = res.body?.getReader();
      if (!reader) throw new FetchError("Empty response body");
      const chunks: Uint8Array[] = [];
      let total = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.length;
        if (total > maxBytes) {
          await reader.cancel();
          throw new FetchError("Response too large", false);
        }
        chunks.push(value);
      }
      const text = new TextDecoder("utf-8").decode(Buffer.concat(chunks));
      return { text, finalUrl: current, contentType: res.headers.get("content-type") ?? "" };
    } catch (e) {
      if (e instanceof FetchError) throw e;
      if (e instanceof Error && e.name === "AbortError") throw new FetchError("Request timed out");
      throw new FetchError(e instanceof Error ? e.message : "Network error");
    } finally {
      clearTimeout(timer);
    }
  }
  throw new FetchError("Too many redirects", false);
}

/* ------------------------------------------------------------- robots.txt */
const robotsCache = new Map<string, { at: number; rules: string[] }>();

export function parseRobots(txt: string, agent = "worldpulsebot"): string[] {
  const disallow: string[] = [];
  let applies = false;
  let specific = false;
  const generic: string[] = [];
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, "").trim();
    const m = line.match(/^([A-Za-z-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const k = m[1].toLowerCase();
    const v = m[2].trim();
    if (k === "user-agent") {
      applies = v.toLowerCase() === agent || v === "*";
      specific = v.toLowerCase() === agent;
    } else if (k === "disallow" && applies && v) {
      (specific ? disallow : generic).push(v);
    }
  }
  // Wildcard patterns are not interpreted by this minimal parser; ignoring them errs on the side of fetching only feeds.
  return (disallow.length ? disallow : generic).filter((r) => !r.includes("*"));
}

export async function robotsAllows(url: string): Promise<boolean> {
  const u = new URL(url);
  let entry = robotsCache.get(u.origin);
  if (!entry || Date.now() - entry.at > 6 * 3600 * 1000) {
    let rules: string[] = [];
    try {
      const r = await safeFetch(`${u.origin}/robots.txt`, { timeoutMs: 6000, maxBytes: 200_000, accept: "text/plain" });
      rules = parseRobots(r.text);
    } catch {
      rules = []; // robots.txt unreachable => no restriction declared
    }
    entry = { at: Date.now(), rules };
    robotsCache.set(u.origin, entry);
  }
  const path = u.pathname + u.search;
  return !entry.rules.some((r) => (r.endsWith("$") ? path === r.slice(0, -1) : path.startsWith(r)));
}
