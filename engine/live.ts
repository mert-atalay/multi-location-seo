// Audit of a live website that this kit does not build.
//
// Many businesses already have their location pages on WordPress or another system and
// are not going to move them. They can still keep the facts here and use this check to
// find where the live pages, and their structured data, have drifted from those facts.

import { parse } from "node-html-parser";
import { robotsFindings } from "./aiCrawlers";
import type { Fetch } from "./adapters/searchConsole";
import { schemaNodes } from "./audit";
import { haversineKm } from "./geo";
import { WEEK, parseHours } from "./hours";
import { absolute, displayName } from "./jsonld";
import type { LinkContext } from "./links";
import { displayPhone, phoneForms, samePhone } from "./load";
import { ids, paths } from "./plan";
import { fill, findWords, matchWords } from "./text";
import type { Finding, HoursInterval, Location, Weekday } from "./types";

/** Where a location's page is: the pattern in `live.locationUrl`, or this kit's own URL. */
export function liveUrl(ctx: LinkContext, location: Location): string {
  const pattern = ctx.config.live.locationUrl;
  return pattern ? fill(pattern, { slug: location.slug, id: location.id }) : absolute(ctx, paths.location(location));
}

const digits = (value: string) => value.replace(/\D/g, "");
const loose = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

function toDay(value: unknown): Weekday | null {
  const name = String(value).replace(/^https?:\/\/schema\.org\//i, "").slice(0, 2);
  const day = (name.charAt(0).toUpperCase() + name.charAt(1).toLowerCase()) as Weekday;
  return WEEK.includes(day) ? day : null;
}

/** Opening hours from a schema.org node, in either of the two forms sites use. Null when the node states none. */
export function hoursFromSchema(node: Record<string, unknown>): HoursInterval[] | null {
  const out: HoursInterval[] = [];
  const spec = node.openingHoursSpecification;
  if (spec !== undefined) {
    for (const entry of Array.isArray(spec) ? spec : [spec]) {
      const item = entry as Record<string, unknown>;
      // Entries with a date range are holiday hours, not the normal week.
      if (item.validFrom !== undefined || item.validThrough !== undefined) continue;
      const opens = String(item.opens ?? "").slice(0, 5);
      const closes = String(item.closes ?? "").slice(0, 5);
      if (!/^\d\d:\d\d$/.test(opens) || !/^\d\d:\d\d$/.test(closes) || opens === closes) continue;
      for (const raw of Array.isArray(item.dayOfWeek) ? item.dayOfWeek : [item.dayOfWeek]) {
        const day = toDay(raw);
        if (day) out.push({ day, opens, closes });
      }
    }
  } else if (node.openingHours !== undefined) {
    const text = (Array.isArray(node.openingHours) ? node.openingHours : [node.openingHours]).join("; ");
    try {
      out.push(...parseHours(text));
    } catch {
      return null;
    }
  } else {
    return null;
  }
  return out.sort((a, b) => WEEK.indexOf(a.day) - WEEK.indexOf(b.day) || a.opens.localeCompare(b.opens));
}

const hoursKey = (hours: HoursInterval[]) => hours.map((h) => `${h.day} ${h.opens}-${h.closes}`);

/** Compare one fetched page with the location's row. */
export function auditLivePage(ctx: LinkContext, location: Location, url: string, status: number, html: string, xRobotsTag = ""): Finding[] {
  const findings: Finding[] = [];
  const where = `${location.id} ${url}`;
  const add = (code: string, severity: Finding["severity"], message: string, fix?: string) => findings.push({ code, severity, where, message, ...(fix ? { fix } : {}) });

  if (status !== 200) {
    add("live/unreachable", "error", `The page answered with status ${status}.`, "Check the URL pattern in live.locationUrl, or the location's slug.");
    return findings;
  }
  const root = parse(html);
  const body = root.querySelector("body") ?? root;
  for (const hidden of body.querySelectorAll("script, style, noscript, template")) hidden.remove();
  const text = body.text;

  // What a visitor can read.
  if (!loose(text).includes(loose(location.street))) add("live/fact-not-visible", "error", `The street address "${location.street}" is not on the page.`);
  if (!loose(text).includes(loose(location.postalCode))) add("live/fact-not-visible", "error", `The postal code "${location.postalCode}" is not on the page.`);
  const pageDigits = digits(text);
  if (!phoneForms(location.phone).some((form) => pageDigits.includes(form))) add("live/fact-not-visible", "error", `The phone number ${displayPhone(location.phone)} is not on the page.`, "Either the page shows a different number or none. Find out which number is right.");

  // What the page tells search engines about itself.
  // Every robots tag that applies to all crawlers or to Google, plus the response header
  // unless it is addressed to some other crawler by name.
  const metaRobots = root
    .querySelectorAll("meta")
    .filter((meta) => /^(robots|googlebot)$/i.test(meta.getAttribute("name") ?? ""))
    .map((meta) => meta.getAttribute("content") ?? "");
  // "otherbot: nosnippet" names a crawler; "max-snippet:0" and "unavailable_after: ..." are directives.
  const headerAgent = /^\s*([a-z0-9_-]+)\s*:/i.exec(xRobotsTag)?.[1]?.toLowerCase();
  const isDirective = headerAgent !== undefined && /^(max-snippet|max-image-preview|max-video-preview|unavailable_after)$/.test(headerAgent);
  const header = headerAgent && !isDirective && headerAgent !== "googlebot" ? "" : xRobotsTag;
  const robots = [...metaRobots, header].join(", ");
  const planned = ctx.pageById.get(ids.location(location.id));
  if (/noindex/i.test(robots) && planned?.index) add("live/noindex", "warning", "The page carries noindex, so it cannot appear in search.", "Remove the noindex unless the page is meant to be hidden.");
  const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute("href");
  const samePage = (a: string, b: string) => a.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase() === b.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
  if (!canonical) add("live/canonical", "warning", "The page has no canonical link.");
  else if (!samePage(canonical, url)) add("live/canonical", "warning", `The canonical points to ${canonical}, a different page.`, "A location page should name itself as canonical.");
  // What the page lets AI search do with it.
  if (/\bnosnippet\b|max-snippet\s*:\s*0\b/i.test(robots) && planned?.index) {
    add("ai/nosnippet", "warning", "The page carries nosnippet or max-snippet:0. Google will not quote it in search results, AI Overviews or AI Mode.", "Remove the directive unless the page is meant to stay out of answers.");
  }
  const streetWords = matchWords(location.street);
  const cityWords = matchWords(location.city);
  const sentence = body.querySelectorAll("p, li, dd").some((block) => {
    // A footer listing every branch, and text Google is told not to quote, do not count.
    if (block.closest("footer") || block.closest("[data-nosnippet]")) return false;
    const words = matchWords(block.text);
    return words.length >= 12 && findWords(words, streetWords) >= 0 && findWords(words, cityWords) >= 0;
  });
  if (!sentence) {
    add("ai/no-answer-passage", "info", "No paragraph on the page says where this location is in a sentence. Assistants quote sentences, and an address block alone gives them nothing to quote.", "Add a short paragraph with the name, address, hours and phone. The get_location tool returns one as `answer`, written from the data.");
  }
  const h1 = root.querySelectorAll("h1").length;
  if (h1 !== 1) add("live/h1-count", "warning", `The page has ${h1} h1 headings; it should have one.`);

  // Structured data against the row.
  const nodes: Record<string, unknown>[] = [];
  for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      schemaNodes(JSON.parse(script.text), nodes);
    } catch {
      add("live/schema-invalid", "error", "A JSON-LD block on the page is not valid JSON.");
    }
  }
  const business = nodes.find((n) => typeof n.address === "object" && n.address !== null && n["@type"] !== "Organization") ?? nodes.find((n) => typeof n.address === "object" && n.address !== null);
  if (!business) {
    add("live/schema-missing", "warning", "No structured data with an address was found.", `Add ${ctx.dataset.brand.schemaType} markup for ${displayName(ctx, location)}. The engine can produce it: see the get_location tool or engine/jsonld.ts.`);
    return findings;
  }
  const address = business.address as Record<string, unknown>;
  const differs = (label: string, theirs: unknown, ours: string, same: boolean) => {
    if (theirs === undefined || theirs === "") add("live/schema-incomplete", "warning", `The structured data has no ${label}.`);
    else if (!same) add("live/schema-mismatch", "error", `The structured data says ${label} "${String(theirs)}"; the data says "${ours}".`, "Find out which is right, then correct the page or the row.");
  };
  differs("phone", business.telephone, location.phone, samePhone(String(business.telephone ?? ""), location.phone));
  differs("street address", address.streetAddress, location.street, loose(String(address.streetAddress ?? "")).includes(loose(location.street)));
  differs("city", address.addressLocality, location.city, loose(String(address.addressLocality ?? "")) === loose(location.city));
  differs("postal code", address.postalCode, location.postalCode, loose(String(address.postalCode ?? "")) === loose(location.postalCode));

  const geo = business.geo as Record<string, unknown> | undefined;
  if (geo && Number.isFinite(Number(geo.latitude)) && Number.isFinite(Number(geo.longitude))) {
    const km = haversineKm(location, { lat: Number(geo.latitude), lng: Number(geo.longitude) });
    if (km > 0.3) add("live/schema-mismatch", "warning", `The coordinates in the structured data are ${km.toFixed(1)} km from the ones in the data.`);
  }

  if (location.status === "open") {
    const theirs = hoursFromSchema(business);
    if (theirs === null) add("live/schema-incomplete", "info", "The structured data states no opening hours.");
    else {
      const ours = hoursKey(location.hours);
      const stated = hoursKey(theirs);
      const onlyOurs = ours.filter((h) => !stated.includes(h));
      const onlyTheirs = stated.filter((h) => !ours.includes(h));
      if (onlyOurs.length > 0 || onlyTheirs.length > 0) {
        add("live/schema-hours", "error", `Opening hours differ. Data only: ${onlyOurs.join(", ") || "none"}. Page markup only: ${onlyTheirs.join(", ") || "none"}.`, "Find out which is right, then correct the page or the row.");
      }
    }
  }
  return findings;
}

export async function fetchPage(fetcher: Fetch, url: string): Promise<{ status: number; html: string; xRobotsTag: string }> {
  const response = await fetcher(url, { headers: { "user-agent": "multi-location-seo live audit", accept: "text/html" } });
  return { status: response.status, html: response.ok ? await response.text() : "", xRobotsTag: response.headers?.get("x-robots-tag") ?? "" };
}

/** A text file at the site root: its text, "missing" when the site has none, or "unreadable" when that could not be established. */
export type RootFile = { state: "found"; text: string } | { state: "missing" } | { state: "unreadable"; why: string };

export async function fetchText(fetcher: Fetch, url: string): Promise<RootFile> {
  try {
    const response = await fetcher(url, { headers: { "user-agent": "multi-location-seo live audit", accept: "text/plain" } });
    if (response.status === 404 || response.status === 410) return { state: "missing" };
    if (!response.ok) return { state: "unreadable", why: `status ${response.status}` };
    const text = await response.text();
    // Some sites answer every unknown address with an HTML page and status 200.
    return text.replace(/^\uFEFF/, "").trimStart().startsWith("<") ? { state: "missing" } : { state: "found", text };
  } catch (error) {
    return { state: "unreadable", why: (error as Error).message };
  }
}

/**
 * Checks that apply to the whole live site rather than one page: which AI crawlers
 * robots.txt lets reach the location pages, and whether there is an llms.txt.
 */
export function auditLiveSite(origin: string, pageUrls: string[], robotsFile: RootFile, llmsFile: RootFile): Finding[] {
  const paths = pageUrls.map((url) => {
    try {
      return new URL(url).pathname;
    } catch {
      return "/";
    }
  });
  const findings: Finding[] =
    robotsFile.state === "unreadable"
      ? [{
          code: "ai/robots-unreadable",
          severity: "warning",
          where: `${origin}/robots.txt`,
          message: `robots.txt could not be read (${robotsFile.why}), so crawler access is unknown. Google treats a robots.txt that keeps failing as a block on the whole site.`,
          fix: "Open the address in a browser. If it fails there too, fix it before anything else.",
        }]
      : robotsFindings(robotsFile.state === "found" ? robotsFile.text : null, paths, `${origin}/robots.txt`);
  if (llmsFile.state === "missing") {
    findings.push({ code: "ai/no-llms-txt", severity: "info", where: `${origin}/llms.txt`, message: "There is no llms.txt. It is an optional plain-text map of the site for language models.", fix: "`npm run build` writes one from the data in dist/llms.txt; it can be uploaded to the root of any site." });
  }
  return findings;
}
