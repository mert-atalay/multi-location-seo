// Google Business Profile sync, through the Business Information API (v1).
//
// The data folder is the source of truth. This adapter can:
//   1. import your existing listings into a starter locations file,
//   2. show where each listing differs from the data (phone, website link, hours, address),
//   3. push the data's values to the listings, only when asked to with --apply.
//
// Access: Google must approve your Cloud project for the Business Profile APIs, and the
// signed-in user must manage the locations. Set GBP_ACCOUNT ("accounts/123456789") and
// either GBP_ACCESS_TOKEN, or GBP_CLIENT_ID + GBP_CLIENT_SECRET + GBP_REFRESH_TOKEN.
// Scope: https://www.googleapis.com/auth/business.manage

import { WEEK } from "../hours";
import { normalizePhone } from "../load";
import { slugify } from "../text";
import type { HoursInterval, Location, Weekday } from "../types";
import type { Fetch } from "./searchConsole";

const API = "https://mybusinessbusinessinformation.googleapis.com/v1";
const READ_MASK = "name,title,storeCode,phoneNumbers,storefrontAddress,websiteUri,regularHours,latlng,metadata,openInfo";

interface GbpTime {
  hours?: number;
  minutes?: number;
}

export interface GbpPeriod {
  openDay: string;
  openTime?: GbpTime;
  closeDay: string;
  closeTime?: GbpTime;
}

export interface GbpLocation {
  /** "locations/1234567890" */
  name: string;
  title?: string;
  storeCode?: string;
  phoneNumbers?: { primaryPhone?: string; additionalPhones?: string[] };
  storefrontAddress?: { regionCode?: string; postalCode?: string; administrativeArea?: string; locality?: string; addressLines?: string[] };
  websiteUri?: string;
  regularHours?: { periods?: GbpPeriod[] };
  latlng?: { latitude?: number; longitude?: number };
  metadata?: { placeId?: string; mapsUri?: string };
  openInfo?: { status?: string };
}

export async function gbpAccessToken(fetcher: Fetch, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  if (env.GBP_ACCESS_TOKEN) return env.GBP_ACCESS_TOKEN;
  const { GBP_CLIENT_ID: id, GBP_CLIENT_SECRET: secret, GBP_REFRESH_TOKEN: refresh } = env;
  if (!id || !secret || !refresh) {
    throw new Error("Set GBP_ACCESS_TOKEN, or GBP_CLIENT_ID, GBP_CLIENT_SECRET and GBP_REFRESH_TOKEN. See docs/adapters.md.");
  }
  const body = new URLSearchParams({ client_id: id, client_secret: secret, refresh_token: refresh, grant_type: "refresh_token" });
  const response = await fetcher("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) throw new Error(`Google refused the refresh token (${response.status}): ${await response.text()}`);
  return ((await response.json()) as { access_token: string }).access_token;
}

/** Every location in the account, following pagination. */
export async function listGbpLocations(fetcher: Fetch, token: string, account: string): Promise<GbpLocation[]> {
  const all: GbpLocation[] = [];
  let pageToken = "";
  do {
    const url = `${API}/${account}/locations?readMask=${READ_MASK}&pageSize=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`;
    const response = await fetcher(url, { headers: { authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error(`Listing locations failed (${response.status}): ${await response.text()}`);
    const page = (await response.json()) as { locations?: GbpLocation[]; nextPageToken?: string };
    all.push(...(page.locations ?? []));
    pageToken = page.nextPageToken ?? "";
  } while (pageToken);
  return all;
}

const GBP_DAY: Record<Weekday, string> = { Mo: "MONDAY", Tu: "TUESDAY", We: "WEDNESDAY", Th: "THURSDAY", Fr: "FRIDAY", Sa: "SATURDAY", Su: "SUNDAY" };
const OUR_DAY = Object.fromEntries(Object.entries(GBP_DAY).map(([ours, theirs]) => [theirs, ours])) as Record<string, Weekday>;
const hhmm = (time: GbpTime | undefined) => `${String(time?.hours ?? 0).padStart(2, "0")}:${String(time?.minutes ?? 0).padStart(2, "0")}`;

export function fromGbpHours(periods: GbpPeriod[] | undefined): HoursInterval[] {
  const out: HoursInterval[] = [];
  for (const period of periods ?? []) {
    const day = OUR_DAY[period.openDay];
    if (!day) continue;
    const closes = hhmm(period.closeTime);
    out.push({ day, opens: hhmm(period.openTime), closes: closes === "00:00" ? "24:00" : closes });
  }
  return out.sort((a, b) => WEEK.indexOf(a.day) - WEEK.indexOf(b.day) || a.opens.localeCompare(b.opens));
}

export function toGbpHours(hours: HoursInterval[]): GbpPeriod[] {
  const time = (value: string): GbpTime => {
    const [h, m] = value.split(":").map(Number) as [number, number];
    return { hours: h, ...(m ? { minutes: m } : {}) };
  };
  return hours.map((h) => ({ openDay: GBP_DAY[h.day], openTime: time(h.opens), closeDay: GBP_DAY[h.day], closeTime: time(h.closes) }));
}

/** The compact text form used in the locations file. */
export function hoursText(hours: HoursInterval[]): string {
  const byDay = WEEK.map((day) => ({ day, text: hours.filter((h) => h.day === day).map((h) => `${h.opens}-${h.closes}`) }));
  const parts: string[] = [];
  for (let i = 0; i < byDay.length; ) {
    const current = byDay[i]!;
    let j = i;
    while (j + 1 < byDay.length && byDay[j + 1]!.text.join() === current.text.join()) j++;
    const days = i === j ? current.day : `${current.day}-${byDay[j]!.day}`;
    if (current.text.length === 0) parts.push(`${days} closed`);
    else for (const range of current.text) parts.push(`${days} ${range}`);
    i = j + 1;
  }
  return parts.join("; ");
}

/** Pair each data row with its listing: by store code first, then by place id. */
export function matchListings(locations: Location[], listings: GbpLocation[]): { matched: { location: Location; listing: GbpLocation }[]; unmatchedRows: Location[]; unmatchedListings: GbpLocation[] } {
  const used = new Set<string>();
  const matched: { location: Location; listing: GbpLocation }[] = [];
  const unmatchedRows: Location[] = [];
  for (const location of locations) {
    const listing =
      listings.find((g) => !used.has(g.name) && g.storeCode !== undefined && g.storeCode === location.id) ??
      listings.find((g) => !used.has(g.name) && location.placeId !== undefined && g.metadata?.placeId === location.placeId);
    if (listing) {
      used.add(listing.name);
      matched.push({ location, listing });
    } else unmatchedRows.push(location);
  }
  return { matched, unmatchedRows, unmatchedListings: listings.filter((g) => !used.has(g.name)) };
}

export type SyncField = "phone" | "website" | "hours" | "address";

export interface FieldDiff {
  field: SyncField;
  /** What the data says, in readable form. */
  ours: string;
  /** What the listing says now. */
  theirs: string;
}

const digits = (value: string | undefined) => (value ?? "").replace(/\D/g, "");
const stripUrl = (url: string | undefined) => (url ?? "").split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
const addressLine = (l: Location) => (l.unit ? `${l.unit}, ${l.street}` : l.street);
const flatAddress = (a: GbpLocation["storefrontAddress"]) =>
  [(a?.addressLines ?? []).join(", "), a?.locality, a?.administrativeArea, a?.postalCode, a?.regionCode].filter(Boolean).join(", ");

/** The link the listing should carry: the location's own page, with any tracking parameters you configured. */
export function listingWebsite(pageUrl: string, params: string): string {
  return params ? `${pageUrl}?${params.replace(/^\?/, "")}` : pageUrl;
}

/** Where a listing differs from its row. Only fields this tool can write are compared. */
export function diffListing(location: Location, listing: GbpLocation, pageUrl: string, websiteParams = ""): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const theirPhone = normalizePhone(listing.phoneNumbers?.primaryPhone ?? "", location.country) ?? listing.phoneNumbers?.primaryPhone ?? "";
  if (digits(theirPhone) !== digits(location.phone)) diffs.push({ field: "phone", ours: location.phone, theirs: theirPhone || "(none)" });

  if (stripUrl(listing.websiteUri) !== stripUrl(pageUrl)) {
    diffs.push({ field: "website", ours: listingWebsite(pageUrl, websiteParams), theirs: listing.websiteUri ?? "(none)" });
  }
  if (location.status === "open") {
    const ours = hoursText(location.hours);
    const theirs = hoursText(fromGbpHours(listing.regularHours?.periods));
    if (ours !== theirs) diffs.push({ field: "hours", ours, theirs: listing.regularHours?.periods ? theirs : "(none)" });
  }
  const oursAddress = [addressLine(location), location.city, location.region, location.postalCode, location.country].join(", ");
  const theirsAddress = flatAddress(listing.storefrontAddress);
  const norm = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (norm(oursAddress) !== norm(theirsAddress)) diffs.push({ field: "address", ours: oursAddress, theirs: theirsAddress || "(none)" });
  return diffs;
}

export interface ListingPatch {
  updateMask: string;
  body: Partial<GbpLocation>;
}

/**
 * The PATCH that makes the listing agree with the row, for the chosen fields.
 * The address is only included when asked for by name, because Google may ask the
 * business to verify again after an address change.
 */
export function buildPatch(location: Location, diffs: FieldDiff[], fields: SyncField[], pageUrl: string, websiteParams = ""): ListingPatch | null {
  const body: Partial<GbpLocation> = {};
  const mask: string[] = [];
  for (const diff of diffs) {
    if (!fields.includes(diff.field)) continue;
    if (diff.field === "phone") {
      body.phoneNumbers = { primaryPhone: location.phone };
      mask.push("phoneNumbers");
    } else if (diff.field === "website") {
      body.websiteUri = listingWebsite(pageUrl, websiteParams);
      mask.push("websiteUri");
    } else if (diff.field === "hours") {
      body.regularHours = { periods: toGbpHours(location.hours) };
      mask.push("regularHours");
    } else {
      body.storefrontAddress = {
        regionCode: location.country,
        postalCode: location.postalCode,
        administrativeArea: location.region,
        locality: location.city,
        addressLines: [addressLine(location)],
      };
      mask.push("storefrontAddress");
    }
  }
  return mask.length > 0 ? { updateMask: mask.join(","), body } : null;
}

export async function applyPatch(fetcher: Fetch, token: string, listingName: string, patch: ListingPatch): Promise<void> {
  const response = await fetcher(`${API}/${listingName}?updateMask=${encodeURIComponent(patch.updateMask)}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify(patch.body),
  });
  if (!response.ok) throw new Error(`Updating ${listingName} failed (${response.status}): ${await response.text()}`);
}

/** Turn a listing into a row for locations.csv. The local text is left for a person to write. */
export function listingToRow(listing: GbpLocation, brandName: string, today: string): Record<string, string> {
  const address = listing.storefrontAddress ?? {};
  const [street = "", ...rest] = address.addressLines ?? [];
  const title = listing.title ?? "";
  const shortName = title.toLowerCase().startsWith(brandName.toLowerCase()) ? title.slice(brandName.length).replace(/^[\s\-–|,:]+/, "") : title;
  const name = shortName || address.locality || title;
  const country = address.regionCode ?? "";
  const status = listing.openInfo?.status === "CLOSED_PERMANENTLY" ? "closed" : listing.openInfo?.status === "CLOSED_TEMPORARILY" ? "temporarily-closed" : "open";
  return {
    id: listing.storeCode || slugify(`${address.locality ?? ""} ${name}`) || listing.name.replace("locations/", "loc-"),
    name,
    status,
    street,
    unit: rest.join(", "),
    city: address.locality ?? "",
    region: address.administrativeArea ?? "",
    region_name: address.administrativeArea ?? "",
    postal_code: address.postalCode ?? "",
    country,
    lat: listing.latlng?.latitude !== undefined ? String(listing.latlng.latitude) : "",
    lng: listing.latlng?.longitude !== undefined ? String(listing.latlng.longitude) : "",
    phone: normalizePhone(listing.phoneNumbers?.primaryPhone ?? "", country) ?? listing.phoneNumbers?.primaryPhone ?? "",
    hours: hoursText(fromGbpHours(listing.regularHours?.periods)),
    place_id: listing.metadata?.placeId ?? "",
    verified_on: today,
    review_by: "",
  };
}
