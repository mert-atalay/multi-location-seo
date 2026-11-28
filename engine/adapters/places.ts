// Listing check: compare each location row with its Google Business Profile, read through
// the Places API (New). It only reads. Set GOOGLE_MAPS_API_KEY and put the listing's
// place id in the `place_id` column.
//
// The website and the listing disagreeing about a phone number or closing time is one of
// the most common faults in multi-location search. This finds it before a customer does.

import { WEEK, formatTime } from "../hours";
import type { Finding, Location } from "../types";
import type { Fetch } from "./searchConsole";

export interface PlaceDetails {
  displayName?: { text?: string };
  formattedAddress?: string;
  internationalPhoneNumber?: string;
  websiteUri?: string;
  businessStatus?: string;
  regularOpeningHours?: {
    periods?: { open?: { day?: number; hour?: number; minute?: number }; close?: { day?: number; hour?: number; minute?: number } }[];
  };
}

const FIELDS = "displayName,formattedAddress,internationalPhoneNumber,websiteUri,businessStatus,regularOpeningHours";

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
  for (const period of place.regularOpeningHours?.periods ?? []) {
    if (period.open?.day === undefined) continue;
    const day = WEEK[(period.open.day + 6) % 7]!;
    const closes = period.close ? hhmm(period.close.hour, period.close.minute) : "24:00";
    out.add(`${day} ${hhmm(period.open.hour, period.open.minute)}-${closes === "00:00" ? "24:00" : closes}`);
  }
  return out;
}

const digits = (value: string) => value.replace(/\D/g, "");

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
  if (place.internationalPhoneNumber && digits(place.internationalPhoneNumber) !== digits(location.phone)) {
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
