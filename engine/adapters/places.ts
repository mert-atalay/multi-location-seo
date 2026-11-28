// Listing check: compare each location row with its Google Business Profile, read through
// the Places API (New). It only reads. Set GOOGLE_MAPS_API_KEY and put the listing's
// place id in the `place_id` column.
//
// The website and the listing disagreeing about a phone number or closing time is one of
// the most common faults in multi-location search. This finds it before a customer does.

import { WEEK, formatTime } from "../hours";
import { samePhone } from "../load";
import type { Finding, Location } from "../types";
import type { Fetch } from "./searchConsole";

export interface PlaceDetails {
  displayName?: { text?: string };
  formattedAddress?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  businessStatus?: string;
  rating?: number;
  userRatingCount?: number;
  primaryTypeDisplayName?: { text?: string };
  regularOpeningHours?: {
    periods?: { open?: { day?: number; hour?: number; minute?: number }; close?: { day?: number; hour?: number; minute?: number } }[];
  };
}

const FIELDS = "displayName,formattedAddress,internationalPhoneNumber,websiteUri,businessStatus,regularOpeningHours,rating,userRatingCount,primaryTypeDisplayName";

export async function fetchPlace(fetcher: Fetch, apiKey: string, placeId: string): Promise<PlaceDetails> {
  const response = await fetcher(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { "X-Goog-Api-Key": apiKey, "X-Goog-FieldMask": FIELDS },
  });
  if (!response.ok) throw new Error(`Places API returned ${response.status} for ${placeId}: ${await response.text()}`);
  return (await response.json()) as PlaceDetails;
}

const hhmm = (hour = 0, minute = 0) => `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;

/** Google's periods (Sunday is day 0) as "Mo 09:00-18:00" strings, for comparison with our rows. */
export function listingHours(place: PlaceDetails): Set<string> {
  const out = new Set<string>();
  const periods = place.regularOpeningHours?.periods ?? [];
  // A place that never closes is returned as one period that opens on Sunday at midnight and has no close.
  const first = periods[0];
  if (periods.length === 1 && first && !first.close && first.open?.day === 0 && !first.open.hour && !first.open.minute) {
    return new Set(WEEK.map((day) => `${day} 00:00-24:00`));
  }
  for (const period of periods) {
    if (period.open?.day === undefined) continue;
    const day = WEEK[(period.open.day + 6) % 7]!;
    const closes = period.close ? hhmm(period.close.hour, period.close.minute) : "24:00";
    out.add(`${day} ${hhmm(period.open.hour, period.open.minute)}-${closes === "00:00" ? "24:00" : closes}`);
  }
  return out;
}

export function compareListing(location: Location, place: PlaceDetails, brandName: string, pageUrl: string): Finding[] {
  const findings: Finding[] = [];
  const where = `${location.id} (${location.name})`;
  const differ = (code: string, message: string, fix: string) => findings.push({ code, severity: "warning", where, message, fix });
  const fixBoth = "Find out which is right, then correct the row or the Business Profile.";

  const expectedStatus = location.status === "open" ? "OPERATIONAL" : location.status === "temporarily-closed" ? "CLOSED_TEMPORARILY" : undefined;
  if (expectedStatus && place.businessStatus && place.businessStatus !== expectedStatus) {
    differ("listing/status", `The listing says ${place.businessStatus}; the data says "${location.status}".`, fixBoth);
  }
  const name = place.displayName?.text ?? "";
  if (name && !name.toLowerCase().includes(brandName.toLowerCase())) {
    differ("listing/name", `The listing is named "${name}", which does not contain "${brandName}".`, "Check that place_id points at the right listing.");
  }
  if (place.internationalPhoneNumber && !samePhone(place.internationalPhoneNumber, location.phone)) {
    differ("listing/phone", `The listing shows ${place.internationalPhoneNumber}; the data has ${location.phone}.`, fixBoth);
  }
  if (!place.websiteUri) {
    differ("listing/website", "The listing has no website link.", `Set it to ${pageUrl} in the Business Profile.`);
  } else {
    const strip = (url: string) => url.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();
    if (strip(place.websiteUri) !== strip(pageUrl)) {
      differ("listing/website", `The listing links to ${place.websiteUri}, not to this location's own page.`, `Point the Business Profile website link at ${pageUrl}.`);
    }
  }
  if (location.status === "open" && place.regularOpeningHours?.periods) {
    const theirs = listingHours(place);
    const ours = new Set(location.hours.map((h) => `${h.day} ${h.opens}-${h.closes}`));
    const pretty = (entry: string) => {
      const [day, range] = entry.split(" ") as [string, string];
      const [opens, closes] = range.split("-") as [string, string];
      return `${day} ${formatTime(opens, "24h")} to ${formatTime(closes, "24h")}`;
    };
    const onlyOurs = [...ours].filter((e) => !theirs.has(e)).map(pretty);
    const onlyTheirs = [...theirs].filter((e) => !ours.has(e)).map(pretty);
    if (onlyOurs.length > 0 || onlyTheirs.length > 0) {
      differ(
        "listing/hours",
        `Hours differ. Data only: ${onlyOurs.join(", ") || "none"}. Listing only: ${onlyTheirs.join(", ") || "none"}.`,
        fixBoth,
      );
    }
  }
  return findings;
}

export interface ListingHealth {
  locationId: string;
  name: string;
  status: string;
  category: string;
  rating?: number;
  reviews?: number;
  differences: number;
}

/**
 * Findings that only make sense across the whole network: a location rated well below
 * the floor you set, or with far fewer reviews than its sister locations.
 */
export function networkFindings(rows: ListingHealth[], minRating: number): Finding[] {
  const findings: Finding[] = [];
  const counts = rows.map((r) => r.reviews).filter((n): n is number => n !== undefined).sort((a, b) => a - b);
  const median = counts.length > 0 ? counts[Math.floor(counts.length / 2)]! : 0;
  const categories = new Map<string, number>();
  for (const row of rows) if (row.category) categories.set(row.category, (categories.get(row.category) ?? 0) + 1);
  const commonCategory = [...categories.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  for (const row of rows) {
    const where = `${row.locationId} (${row.name})`;
    if (row.rating !== undefined && row.rating < minRating) {
      findings.push({ code: "listing/low-rating", severity: "warning", where, message: `Rated ${row.rating.toFixed(1)} from ${row.reviews ?? 0} reviews (your floor is ${minRating.toFixed(1)}).`, fix: "Read the recent reviews for a repeated complaint, and reply to them." });
    }
    if (row.reviews !== undefined && counts.length >= 3 && median >= 10 && row.reviews < median / 2) {
      findings.push({ code: "listing/few-reviews", severity: "info", where, message: `${row.reviews} reviews; the network median is ${median}.`, fix: "Ask this location to invite reviews the way the others do." });
    }
    if (commonCategory && row.category && row.category !== commonCategory && categories.get(commonCategory)! >= rows.length / 2) {
      findings.push({ code: "listing/category", severity: "warning", where, message: `Primary category is "${row.category}"; most of your listings use "${commonCategory}".`, fix: "Check the primary category in Business Profile. It is one of the strongest local ranking inputs." });
    }
  }
  return findings;
}
