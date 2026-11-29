/**
 * Safe RSS 2.0 / RSS 1.0 (RDF) / Atom parser.
 *
 * Input:  raw XML text from an untrusted source.
 * Output: normalised items { guid, title, url, publishedAt (UTC Date | null), description, issues[] }.
 *
 * Security: fast-xml-parser does not resolve external entities or DTDs; we additionally cap the
 * number of items, strip all markup from text fields and validate every URL.
 */
import { XMLParser } from "fast-xml-parser";
import { stripHtml, truncate } from "@/utils/text";
import { validateExternalUrl } from "@/utils/url";

export interface ParsedItem {
  guid: string | null;
  title: string;
  url: string;
  publishedAt: Date | null;
  description: string | null;
  issues: string[];
}

export interface ParsedFeed {
  format: "rss" | "atom" | "rdf";
  title: string | null;
  items: ParsedItem[];
  skipped: number;
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  textNodeName: "#text",
  processEntities: true,
  trimValues: true,
  parseTagValue: false,
  parseAttributeValue: false,
  isArray: (name) => ["item", "entry", "link", "category"].includes(name),
});

const text = (v: unknown): string => {
  if (v == null) return "";
  if (typeof v === "string") return v;
  if (typeof v === "number") return String(v);
  if (Array.isArray(v)) return text(v[0]);
  if (typeof v === "object") return text((v as Record<string, unknown>)["#text"]);
  return "";
};

/** Parse RFC-822 / ISO-8601 dates to UTC. Returns null for invalid or absurd (far-future) dates. */
export function parseFeedDate(raw: string | undefined | null, now = new Date()): Date | null {
  if (!raw) return null;
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime())) return null;
  if (d.getTime() > now.getTime() + 24 * 3600 * 1000) return null; // future-dated => metadata error
  if (d.getFullYear() < 2000) return null;
  return d;
}

function atomLink(links: unknown): string {
  const arr = Array.isArray(links) ? links : [links];
  let fallback = "";
  for (const l of arr) {
    if (!l || typeof l !== "object") {
      if (typeof l === "string") fallback ||= l;
      continue;
    }
    const o = l as Record<string, string>;
    if (!o["@_href"]) continue;
    if (!o["@_rel"] || o["@_rel"] === "alternate") return o["@_href"];
    fallback ||= o["@_href"];
  }
  return fallback;
}

export function parseFeed(xml: string, opts: { maxItems?: number; maxExcerpt?: number; baseUrl?: string } = {}): ParsedFeed {
  const maxItems = opts.maxItems ?? 50;
  const maxExcerpt = opts.maxExcerpt ?? 400;
  if (!xml || xml.length < 20) throw new Error("Empty feed");
  const cleaned = xml.replace(/^\uFEFF/, "").replace(/<!DOCTYPE[^>[]*(\[[\s\S]*?\])?\s*>/gi, "");
  let doc: Record<string, any>;
  try {
    doc = parser.parse(cleaned);
  } catch (e) {
    throw new Error("Malformed XML: " + (e instanceof Error ? e.message : "parse error"));
  }

  const out: ParsedItem[] = [];
  let skipped = 0;
  let format: ParsedFeed["format"];
  let rawItems: any[];
  let feedTitle: string | null = null;

  if (doc.rss?.channel) {
    format = "rss";
    const ch = Array.isArray(doc.rss.channel) ? doc.rss.channel[0] : doc.rss.channel;
    rawItems = ch.item ?? [];
    feedTitle = text(ch.title) || null;
  } else if (doc.feed) {
    format = "atom";
    rawItems = doc.feed.entry ?? [];
    feedTitle = text(doc.feed.title) || null;
  } else if (doc["rdf:RDF"]) {
    format = "rdf";
    rawItems = doc["rdf:RDF"].item ?? [];
    feedTitle = text(doc["rdf:RDF"].channel?.title) || null;
  } else {
    throw new Error("Unrecognised feed format (expected RSS, RDF or Atom)");
  }

  for (const it of rawItems.slice(0, maxItems * 2)) {
    if (out.length >= maxItems) break;
    const issues: string[] = [];
    const title = stripHtml(text(it.title));
    let url =
      format === "atom"
        ? atomLink(it.link)
        : text(it.link) || text(it["feedburner:origLink"]) || (text(it.guid).startsWith("http") ? text(it.guid) : "");
    if (url && opts.baseUrl && url.startsWith("/")) url = new URL(url, opts.baseUrl).toString();
    if (!title) {
      skipped++;
      continue;
    }
    if (!url || !validateExternalUrl(url).ok) {
      skipped++;
      continue;
    }
    const rawDate = text(it.pubDate) || text(it.published) || text(it.updated) || text(it["dc:date"]) || text(it.date);
    const publishedAt = parseFeedDate(rawDate);
    if (!publishedAt) issues.push(rawDate ? "invalid_date" : "missing_date");
    const rawDesc = text(it.description) || text(it.summary) || text(it["content:encoded"]) || text(it.content) || text(it["media:description"]);
    const description = rawDesc ? truncate(stripHtml(rawDesc), maxExcerpt) : "";
    if (!description) issues.push("missing_description");
    out.push({
      guid: text(it.guid) || text(it.id) || null,
      title: truncate(title, 300),
      url,
      publishedAt,
      description: description || null,
      issues,
    });
  }
  return { format, title: feedTitle, items: out, skipped };
}
