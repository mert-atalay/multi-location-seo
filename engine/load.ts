// Read the data folder and turn it into typed records.
// A row that fails a check is reported and left out, so one bad row never breaks the build
// of the others, and never reaches a page.

import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Config } from "./config";
import { parseCsv } from "./csv";
import { haversineKm } from "./geo";
import { parseHours, parseSpecialHours } from "./hours";
import { SLUG, hasPlaceholder, isIsoDate, slugify } from "./text";
import type { Brand, Dataset, Faq, Finding, Location, LocationStatus, Offering, Service } from "./types";

const DEMO_DIR = "examples/northbound";

/** data/ when you have created it, the bundled demo otherwise. */
export function resolveDataDir(config: Config, root = process.cwd()): string {
  if (config.dataDir !== "auto") return resolve(root, config.dataDir);
  const own = resolve(root, "data");
  return existsSync(join(own, "brand.json")) ? own : resolve(root, DEMO_DIR);
}

interface Row {
  line: number;
  values: Record<string, string>;
}

function readTable(dir: string, name: string, findings: Finding[]): { file: string; rows: Row[] } {
  const csv = join(dir, `${name}.csv`);
  const json = join(dir, `${name}.json`);
  if (existsSync(csv)) {
    try {
      return { file: `${name}.csv`, rows: parseCsv(readFileSync(csv, "utf8")).rows };
    } catch (error) {
      findings.push({ code: "data/unreadable-file", severity: "error", where: `${name}.csv`, message: (error as Error).message });
      return { file: `${name}.csv`, rows: [] };
    }
  }
  if (existsSync(json)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(json, "utf8"));
      if (!Array.isArray(parsed)) throw new Error("expected a JSON array of records");
      const rows = parsed.map((record, index) => {
        const values: Record<string, string> = {};
        for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
          values[key] = value === null || value === undefined ? "" : String(value).trim();
        }
        return { line: index + 1, values };
      });
      return { file: `${name}.json`, rows };
    } catch (error) {
      findings.push({ code: "data/unreadable-file", severity: "error", where: `${name}.json`, message: (error as Error).message });
      return { file: `${name}.json`, rows: [] };
    }
  }
  return { file: `${name}.csv`, rows: [] };
}

const STATUSES: LocationStatus[] = ["open", "coming-soon", "temporarily-closed", "closed"];

/**
 * Accepts "+1 604 555 0142" and, for CA and US, "(604) 555-0142". Returns E.164, or null
 * when the number cannot be read with certainty. Extensions and the British "(0)" habit
 * are refused, because guessing would publish a number that does not ring.
 */
export function normalizePhone(raw: string, country: string): string | null {
  const text = raw.trim();
  if (/[a-z]/i.test(text) || /\(0\)/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  const northAmerican = country === "CA" || country === "US";
  let value: string;
  if (text.startsWith("+")) value = `+${digits}`;
  else if (northAmerican && digits.length === 10) value = `+1${digits}`;
  else if (northAmerican && digits.length === 11 && digits.startsWith("1")) value = `+${digits}`;
  else return null;
  if (value.startsWith("+1") && value.length !== 12) return null;
  return /^\+[1-9]\d{7,14}$/.test(value) ? value : null;
}

/**
 * The forms a number may take on a page, as digit strings: the full international number,
 * and the national number with a one to three digit country code removed.
 */
/**
 * Two profile links are the same page when only the host's case, a fragment or a trailing
 * slash differs. The query string is kept: Apple Maps, Bing and Facebook identify the
 * place in it.
 */
export function profileKey(url: string): string {
  const [, origin = "", rest = ""] = /^(https?:\/\/[^/?#]+)([^#]*)/i.exec(url) ?? [];
  const [path = "", query] = rest.split("?");
  return `${origin.toLowerCase().replace(/^http:/, "https:")}${path.replace(/\/+$/, "")}${query ? `?${query}` : ""}`;
}

export function phoneForms(e164: string): string[] {
  const digits = e164.replace(/\D/g, "");
  if (digits.startsWith("1") && digits.length === 11) return [digits, digits.slice(1)];
  return [digits, ...[1, 2, 3].map((code) => digits.slice(code)).filter((national) => national.length >= 6)];
}

/** True when two phone numbers, however they are written, are the same line. */
export function samePhone(a: string, b: string): boolean {
  const [x, y] = [a.replace(/\D/g, "").replace(/^0+/, ""), b.replace(/\D/g, "").replace(/^0+/, "")];
  if (x === "" || y === "") return false;
  return x === y || phoneForms(`+${x}`).includes(y) || phoneForms(`+${y}`).includes(x);
}

/** Human-readable phone. North American numbers get the usual grouping; others stay in E.164. */
export function displayPhone(e164: string): string {
  const nanp = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  return nanp ? `(${nanp[1]}) ${nanp[2]}-${nanp[3]}` : e164;
}

/** A site-relative path or an https URL. Anything else, including "//host" and "javascript:", is refused. */
export function isLink(value: string): boolean {
  return (value.startsWith("/") && !value.startsWith("//")) || /^https:\/\/[^\s]+$/.test(value);
}

export function loadDataset(dir: string): { dataset: Dataset; findings: Finding[] } {
  const findings: Finding[] = [];
  const problem = (code: string, where: string, message: string, fix?: string, severity: Finding["severity"] = "error") =>
    findings.push({ code, severity, where, message, ...(fix ? { fix } : {}) });

  // ---- brand -------------------------------------------------------------
  let brandRaw: Record<string, unknown> = {};
  const brandFile = join(dir, "brand.json");
  if (!existsSync(brandFile)) {
    problem("data/missing-file", "brand.json", `No brand.json in ${dir}.`, "Run `npm run mlseo init` to create a starter data folder.");
  } else {
    try {
      brandRaw = JSON.parse(readFileSync(brandFile, "utf8")) as Record<string, unknown>;
    } catch (error) {
      problem("data/unreadable-file", "brand.json", (error as Error).message);
    }
  }
  const text = (key: string) => (typeof brandRaw[key] === "string" ? (brandRaw[key] as string).trim() : "");
  for (const key of ["name", "schemaType", "category", "tagline", "description"]) {
    if (existsSync(brandFile) && text(key) === "") problem("data/missing-value", "brand.json", `"${key}" is required.`);
  }
  for (const key of ["bookingUrl", "logo"]) {
    if (text(key) !== "" && !isLink(text(key))) problem("data/bad-link", "brand.json", `"${key}" must start with / or https://.`);
  }
  const sameAs = Array.isArray(brandRaw.sameAs) ? brandRaw.sameAs.filter((v): v is string => typeof v === "string") : [];
  if (sameAs.some((url) => !/^https:\/\/[^\s]+$/.test(url))) problem("data/bad-link", "brand.json", 'Every entry in "sameAs" must be an https:// URL.');
  const safeLink = (key: string) => (text(key) !== "" && isLink(text(key)) ? text(key) : "");

  if (existsSync(brandFile) && Array.isArray(brandRaw.sameAs) && sameAs.length === 0) {
    problem("data/no-sameas", "brand.json", '"sameAs" is empty, so nothing ties the website to the brand\'s other profiles.', "List the brand's own pages elsewhere (social profiles, Wikipedia or Wikidata if it has one). `npm run mlseo entity` looks for a Wikidata entry.", "info");
  }
  const brand: Brand = {
    name: text("name") || "Your brand",
    schemaType: text("schemaType") || "LocalBusiness",
    category: text("category") || "business",
    tagline: text("tagline"),
    description: text("description"),
    sameAs: sameAs.filter((url) => /^https:\/\/[^\s]+$/.test(url)),
    ...(text("legalName") ? { legalName: text("legalName") } : {}),
    ...(safeLink("logo") ? { logo: safeLink("logo") } : {}),
    ...(text("email") ? { email: text("email") } : {}),
    ...(text("priceRange") ? { priceRange: text("priceRange") } : {}),
    ...(text("currency") ? { currency: text("currency") } : {}),
    ...(safeLink("bookingUrl") ? { bookingUrl: safeLink("bookingUrl") } : {}),
    ...(text("bookingLabel") ? { bookingLabel: text("bookingLabel") } : {}),
  };

  let frozenDate: string | undefined;
  const metaFile = join(dir, "meta.json");
  if (existsSync(metaFile)) {
    try {
      const meta = JSON.parse(readFileSync(metaFile, "utf8")) as { frozenDate?: unknown };
      if (typeof meta.frozenDate === "string" && isIsoDate(meta.frozenDate)) frozenDate = meta.frozenDate;
    } catch {
      problem("data/unreadable-file", "meta.json", "meta.json is not valid JSON.", undefined, "warning");
    }
  }

  // ---- locations ---------------------------------------------------------
  const locationTable = readTable(dir, "locations", findings);
  const locations: Location[] = [];
  const seenIds = new Set<string>();
  const seenSlugs = new Set<string>();
  if (locationTable.rows.length === 0 && existsSync(brandFile)) {
    problem("data/no-locations", locationTable.file, "No location rows found.", "Add at least one row to locations.csv.");
  }

  for (const { line, values: v } of locationTable.rows) {
    const where = `${locationTable.file} row ${line}${v.id ? ` (${v.id})` : ""}`;
    const before = findings.length;
    const bad = (code: string, message: string, fix?: string) => problem(code, where, message, fix);
    const get = (key: string) => v[key] ?? "";

    for (const key of ["id", "name", "status", "street", "city", "region", "postal_code", "country", "lat", "lng", "phone", "verified_on", "review_by"]) {
      if (get(key) === "") bad("data/missing-value", `"${key}" is empty.`);
    }
    const id = get("id");
    const slug = get("slug") || slugify(`${get("city")} ${get("name")}`);
    if (id && seenIds.has(id)) bad("data/duplicate-id", `The id "${id}" is used by more than one row.`);
    if (slug === "" && get("name") !== "") {
      bad("data/bad-slug", `No URL could be made from "${get("city")} ${get("name")}", because it has no Latin letters or digits.`, 'Write a URL name in the "slug" column, for example "tokyo-shibuya".');
    }
    if (slug && !SLUG.test(slug)) bad("data/bad-slug", `The slug "${slug}" may only contain lower-case letters, digits and single hyphens.`);
    if (slug && seenSlugs.has(slug)) bad("data/duplicate-slug", `The slug "${slug}" is used by more than one row.`, "Give each location its own slug; two pages cannot share a URL.");

    const status = get("status") as LocationStatus;
    if (get("status") && !STATUSES.includes(status)) bad("data/bad-status", `Status "${get("status")}" is not one of: ${STATUSES.join(", ")}.`);

    const country = get("country").toUpperCase();
    if (country && !/^[A-Z]{2}$/.test(country)) bad("data/bad-country", `Country "${get("country")}" must be a two-letter code such as CA or US.`);

    const lat = Number(get("lat"));
    const lng = Number(get("lng"));
    if (get("lat") && get("lng")) {
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
        bad("data/bad-coordinates", `Latitude "${get("lat")}" and longitude "${get("lng")}" are not valid coordinates.`);
      } else if (lat === 0 && lng === 0) {
        bad("data/bad-coordinates", "Coordinates 0, 0 are in the Gulf of Guinea.", "Enter the real latitude and longitude of the entrance.");
      }
    }

    const phone = get("phone") ? normalizePhone(get("phone"), country) : null;
    if (get("phone") && !phone) bad("data/bad-phone", `Phone "${get("phone")}" could not be read.`, "Use international format with no extension and no (0), for example +16045550142 or +442079460958.");

    let hours: Location["hours"] = [];
    if (get("hours")) {
      try {
        hours = parseHours(get("hours"));
      } catch (error) {
        bad("data/bad-hours", `Hours: ${(error as Error).message}.`, 'Use the form "Mo-Fr 09:00-18:00; Sa 10:00-17:00; Su closed".');
      }
    } else if (status === "open") {
      bad("data/missing-value", '"hours" is empty for an open location.');
    }

    let specialHours: Location["specialHours"] = [];
    if (get("special_hours")) {
      try {
        specialHours = parseSpecialHours(get("special_hours"));
      } catch (error) {
        bad("data/bad-hours", `Special hours: ${(error as Error).message}.`, 'Use the form "2026-12-25 closed; 2026-12-24 09:00-15:00".');
      }
    }

    for (const key of ["verified_on", "review_by", "opens_on", "announcement_expires"]) {
      if (get(key) && !isIsoDate(get(key))) bad("data/bad-date", `"${key}" is "${get(key)}"; dates must be written YYYY-MM-DD.`);
    }
    if (isIsoDate(get("verified_on")) && isIsoDate(get("review_by")) && get("review_by") < get("verified_on")) {
      bad("data/bad-date", "review_by is earlier than verified_on.");
    }
    if (status === "coming-soon" && !get("opens_on")) bad("data/missing-value", 'A coming-soon location needs "opens_on".');
    if (get("announcement") && !get("announcement_expires")) {
      bad("data/missing-value", 'An announcement needs "announcement_expires", so it cannot outlive the event.', "Add the last day the announcement is true.");
    }
    // A new entry starts wherever a separator is followed by a URL, so a ";" or "," inside a URL survives.
    const profileEntries = get("profiles").split(/[;,\s]+(?=https?:\/\/)/i).map((p) => p.trim().replace(/[;,]+$/, "")).filter(Boolean);
    if (profileEntries.some((url) => !/^https:\/\/[^\s]+$/.test(url))) bad("data/bad-link", 'Every entry in "profiles" must be a full https:// URL. Separate entries with a semicolon.');
    const profiles = profileEntries.filter((url, index) => profileEntries.findIndex((other) => profileKey(other) === profileKey(url)) === index);
    for (const key of ["photo", "booking_url"]) {
      if (get(key) && !isLink(get(key))) bad("data/bad-link", `"${key}" must start with / or https://.`);
    }
    if (get("photo") && !get("photo_alt")) {
      problem("data/missing-alt", where, "The photo has no alt text.", 'Describe the photo in "photo_alt".', "warning");
    }
    for (const key of ["local_intro", "directions", "parking", "announcement"]) {
      if (hasPlaceholder(get(key))) bad("content/placeholder", `"${key}" still contains placeholder text.`, "Replace it with the confirmed fact, or leave the field empty.");
    }

    if (findings.slice(before).some((f) => f.severity === "error")) continue;
    seenIds.add(id);
    seenSlugs.add(slug);
    const optional = (key: string, as: string) => (get(key) ? { [as]: get(key) } : {});
    locations.push({
      id,
      slug,
      name: get("name"),
      status,
      street: get("street"),
      city: get("city"),
      region: get("region"),
      regionName: get("region_name") || get("region"),
      postalCode: get("postal_code"),
      country,
      lat,
      lng,
      phone: phone!,
      hours,
      specialHours,
      profiles,
      localIntro: get("local_intro"),
      verifiedOn: get("verified_on"),
      reviewBy: get("review_by"),
      row: line,
      ...optional("opens_on", "opensOn"),
      ...optional("unit", "unit"),
      ...optional("email", "email"),
      ...optional("neighbourhood", "neighbourhood"),
      ...optional("directions", "directions"),
      ...optional("parking", "parking"),
      ...optional("manager", "manager"),
      ...optional("photo", "photo"),
      ...optional("photo_alt", "photoAlt"),
      ...optional("place_id", "placeId"),
      ...optional("booking_url", "bookingUrl"),
      ...optional("announcement", "announcement"),
      ...optional("announcement_expires", "announcementExpires"),
      ...optional("redirect_to", "redirectTo"),
    } as Location);
  }

  // Checks across locations.
  const live = locations.filter((l) => l.status !== "closed");
  const byPhone = new Map<string, Location>();
  const byAddress = new Map<string, Location>();
  const byProfile = new Map<string, Location>();
  for (const location of live) {
    const where = `${locationTable.file} row ${location.row} (${location.id})`;
    for (const url of location.profiles) {
      const other = byProfile.get(profileKey(url));
      if (other && other.id !== location.id) {
        problem("data/duplicate-profile", where, `The profile ${url} is also on ${other.id}.`, "Each location needs its own profile on a platform. A page for the whole brand belongs in sameAs in brand.json.", "warning");
      } else byProfile.set(profileKey(url), location);
      if (brand.sameAs.some((same) => profileKey(same) === profileKey(url))) {
        problem("data/duplicate-profile", where, `The profile ${url} is the brand's own page from brand.json.`, "Put only this location's own page here.", "warning");
      }
    }
    const samePhone = byPhone.get(location.phone);
    if (samePhone) {
      problem("data/duplicate-phone", where, `Same phone number as ${samePhone.id}.`, "Each location needs its own number, or search engines may merge the listings.", "warning");
    } else byPhone.set(location.phone, location);
    const address = `${location.street}|${location.unit ?? ""}|${location.city}|${location.postalCode}`.toLowerCase();
    const sameAddress = byAddress.get(address);
    if (sameAddress) problem("data/duplicate-address", where, `Same address as ${sameAddress.id}.`);
    else byAddress.set(address, location);
    const farFrom = live.find(
      (other) => other.id !== location.id && other.city === location.city && other.region === location.region && haversineKm(location, other) > 60,
    );
    if (farFrom) {
      problem("data/coordinates-far", where, `Coordinates are more than 60 km from ${farFrom.id}, which is in the same city.`, "Check the latitude and longitude of both rows.", "warning");
    }
  }
  for (const location of locations.filter((l) => l.status === "closed")) {
    const where = `${locationTable.file} row ${location.row} (${location.id})`;
    const target = locations.find((l) => l.id === location.redirectTo);
    if (!location.redirectTo) {
      problem("data/closed-without-redirect", where, "This closed location has no redirect, so its old URL will return 404.", 'Put the id of the nearest open location in "redirect_to".', "warning");
    } else if (!target || target.status === "closed") {
      problem("data/bad-redirect", where, `redirect_to "${location.redirectTo}" is not a live location.`);
    }
  }

  // ---- services ----------------------------------------------------------
  const serviceTable = readTable(dir, "services", findings);
  const services: Service[] = [];
  const serviceIds = new Set<string>();
  const serviceSlugs = new Set<string>();
  for (const { line, values: v } of serviceTable.rows) {
    const where = `${serviceTable.file} row ${line}${v.id ? ` (${v.id})` : ""}`;
    const before = findings.length;
    for (const key of ["id", "name", "summary", "description"]) {
      if (!v[key]) problem("data/missing-value", where, `"${key}" is empty.`);
    }
    const id = v.id ?? "";
    const slug = v.slug || slugify(v.name ?? "");
    if (id && serviceIds.has(id)) problem("data/duplicate-id", where, `The id "${id}" is used by more than one row.`);
    if (slug === "" && v.name) problem("data/bad-slug", where, `No URL could be made from "${v.name}", because it has no Latin letters or digits.`, 'Write a URL name in the "slug" column.');
    if (slug && !SLUG.test(slug)) problem("data/bad-slug", where, `The slug "${slug}" may only contain lower-case letters, digits and single hyphens.`);
    if (slug && serviceSlugs.has(slug)) problem("data/duplicate-slug", where, `The slug "${slug}" is used by more than one row.`);
    for (const key of ["summary", "description"]) {
      if (hasPlaceholder(v[key] ?? "")) problem("content/placeholder", where, `"${key}" still contains placeholder text.`);
    }
    if (findings.slice(before).some((f) => f.severity === "error")) continue;
    serviceIds.add(id);
    serviceSlugs.add(slug);
    services.push({ id, slug, name: v.name!, summary: v.summary!, description: v.description!, row: line, ...(v.duration ? { duration: v.duration } : {}) });
  }

  // ---- offerings ---------------------------------------------------------
  const offeringTable = readTable(dir, "offerings", findings);
  const offerings: Offering[] = [];
  const seenPairs = new Set<string>();
  const allLocationRows = new Set(locationTable.rows.map((r) => r.values.id));
  for (const { line, values: v } of offeringTable.rows) {
    const where = `${offeringTable.file} row ${line}`;
    const locationId = v.location_id ?? "";
    const serviceId = v.service_id ?? "";
    if (!allLocationRows.has(locationId)) {
      problem("data/unknown-reference", where, `location_id "${locationId}" is not in the locations file.`);
      continue;
    }
    if (!serviceIds.has(serviceId)) {
      problem("data/unknown-reference", where, `service_id "${serviceId}" is not a valid row in the services file.`);
      continue;
    }
    // The location row exists but failed its own checks; that error is already reported.
    if (!seenIds.has(locationId)) continue;
    const pair = `${locationId}|${serviceId}`;
    if (seenPairs.has(pair)) {
      problem("data/duplicate-id", where, `${locationId} already lists ${serviceId}.`);
      continue;
    }
    let priceFrom: number | undefined;
    if (v.price_from) {
      priceFrom = Number(v.price_from);
      if (!Number.isFinite(priceFrom) || priceFrom < 0) {
        problem("data/bad-price", where, `price_from "${v.price_from}" is not a number.`, "Write the number only, without a currency sign.");
        continue;
      }
    }
    if (hasPlaceholder(v.local_note ?? "")) {
      problem("content/placeholder", where, '"local_note" still contains placeholder text.');
      continue;
    }
    seenPairs.add(pair);
    offerings.push({
      locationId,
      serviceId,
      row: line,
      ...(priceFrom !== undefined ? { priceFrom } : {}),
      ...(v.local_note ? { localNote: v.local_note } : {}),
    });
  }

  // ---- faqs --------------------------------------------------------------
  const faqTable = readTable(dir, "faqs", findings);
  const faqs: Faq[] = [];
  const seenQuestions = new Set<string>();
  for (const { line, values: v } of faqTable.rows) {
    const where = `${faqTable.file} row ${line}`;
    const scope = v.scope ?? "";
    const [kind, ref] = scope.split(":");
    const known =
      scope === "brand" ||
      (kind === "service" && serviceIds.has(ref ?? "")) ||
      (kind === "location" && allLocationRows.has(ref ?? ""));
    if (!known) {
      problem("data/unknown-reference", where, `Scope "${scope}" must be "brand", "service:<id>" or "location:<id>" with an existing id.`);
      continue;
    }
    if (!v.question || !v.answer) {
      problem("data/missing-value", where, "A question and an answer are both required.");
      continue;
    }
    if (hasPlaceholder(v.answer)) {
      problem("content/placeholder", where, "The answer still contains placeholder text.");
      continue;
    }
    const key = `${scope}|${v.question.toLowerCase()}`;
    if (seenQuestions.has(key)) {
      problem("data/duplicate-id", where, "This question is already listed for the same scope.", undefined, "warning");
      continue;
    }
    seenQuestions.add(key);
    faqs.push({ scope, question: v.question, answer: v.answer, row: line });
  }

  return {
    dataset: { dir, brand, locations, services, offerings, faqs, ...(frozenDate ? { frozenDate } : {}) },
    findings,
  };
}
