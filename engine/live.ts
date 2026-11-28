// Audit of a live website that this kit does not build.
//
// Many businesses already have their location pages on WordPress or another system and
// are not going to move them. They can still keep the facts here and use this check to
// find where the live pages, and their structured data, have drifted from those facts.

import { parse } from "node-html-parser";
import type { Fetch } from "./adapters/searchConsole";
import { schemaNodes } from "./audit";
import { haversineKm } from "./geo";
import { WEEK, parseHours } from "./hours";
import { absolute, displayName } from "./jsonld";
import type { LinkContext } from "./links";
import { displayPhone, phoneForms, samePhone } from "./load";
import { ids, paths } from "./plan";
import { fill } from "./text";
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
export function auditLivePage(ctx: LinkContext, location: Location, url: string, status: number, html: string): Finding[] {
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
  const robots = root.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "";
  const planned = ctx.pageById.get(ids.location(location.id));
  if (/noindex/i.test(robots) && planned?.index) add("live/noindex", "warning", "The page carries noindex, so it cannot appear in search.", "Remove the noindex unless the page is meant to be hidden.");
  const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute("href");
  const samePage = (a: string, b: string) => a.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase() === b.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
  if (!canonical) add("live/canonical", "warning", "The page has no canonical link.");
  else if (!samePage(canonical, url)) add("live/canonical", "warning", `The canonical points to ${canonical}, a different page.`, "A location page should name itself as canonical.");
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

export async function fetchPage(fetcher: Fetch, url: string): Promise<{ status: number; html: string }> {
  const response = await fetcher(url, { headers: { "user-agent": "multi-location-seo live audit", accept: "text/html" } });
  return { status: response.status, html: response.ok ? await response.text() : "" };
}
