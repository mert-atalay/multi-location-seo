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

import { isDeepStrictEqual } from "node:util";
import { WEEK, isOvernight, upcomingSpecialHours } from "../hours";
import { normalizePhone, samePhone } from "../load";
import { dayBefore, isIsoDate, slugify } from "../text";
import type { HoursInterval, Location, SpecialDay, Weekday } from "../types";
import type { Fetch } from "./searchConsole";

const API = "https://mybusinessbusinessinformation.googleapis.com/v1";
const READ_MASK = "name,title,storeCode,phoneNumbers,storefrontAddress,websiteUri,regularHours,specialHours,latlng,metadata,openInfo";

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

interface GbpDate {
  year: number;
  month: number;
  day: number;
}

export interface GbpSpecialPeriod {
  startDate: GbpDate;
  endDate?: GbpDate;
  openTime?: GbpTime;
  closeTime?: GbpTime;
  closed?: boolean;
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
  specialHours?: { specialHourPeriods?: GbpSpecialPeriod[] };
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
  // A range that runs past midnight closes on the following day.
  const closeDay = (h: HoursInterval) => (isOvernight(h) ? WEEK[(WEEK.indexOf(h.day) + 1) % 7]! : h.day);
  return hours.map((h) => ({ openDay: GBP_DAY[h.day], openTime: time(h.opens), closeDay: GBP_DAY[closeDay(h)], closeTime: time(h.closes) }));
}

const isoDate = (d: GbpDate) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`;

export function fromGbpSpecialHours(periods: GbpSpecialPeriod[] | undefined): SpecialDay[] {
  const days: SpecialDay[] = [];
  for (const period of periods ?? []) {
    const date = isoDate(period.startDate);
    if (period.closed) days.push({ date, closed: true });
    else {
      const closes = hhmm(period.closeTime);
      days.push({ date, closed: false, opens: hhmm(period.openTime), closes: closes === "00:00" ? "24:00" : closes });
    }
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Why a special day cannot be sent as one Business Profile period on its own date, or null when
 * it can. Google takes one period per date that is shorter than 24 hours (closing at 24:00 is
 * allowed). A period past midnight would need an end date on the next day, which this kit
 * does not write yet, so it is refused rather than sent with the wrong date.
 */
export function specialDayProblem(day: SpecialDay): string | null {
  if (day.closed) return null;
  if (day.opens === "00:00" && day.closes === "24:00") return "is open a full 24 hours; Google takes less than 24 hours per period";
  if (isOvernight({ opens: day.opens!, closes: day.closes! })) return "runs past midnight";
  return null;
}

/** The same for a period read from the listing, which can also end on the next day. */
function listingPeriodProblem(period: GbpSpecialPeriod): string | null {
  // For a closed day Google ignores the end date and the times.
  if (period.closed) return null;
  if (period.endDate && isoDate(period.endDate) !== isoDate(period.startDate)) return "ends on the next day";
  return specialDayProblem(fromGbpSpecialHours([period])[0]!);
}

const periodText = (period: GbpSpecialPeriod) => {
  const start = isoDate(period.startDate);
  if (period.closed) return `${start} closed`;
  const end = period.endDate ? isoDate(period.endDate) : start;
  return end === start ? `${start} ${hhmm(period.openTime)}-${hhmm(period.closeTime)}` : `${start} ${hhmm(period.openTime)} to ${end} ${hhmm(period.closeTime)}`;
};

/** Business Profile periods for the given days. Throws for a day one period cannot hold (see specialDayProblem). */
export function toGbpSpecialHours(days: SpecialDay[]): GbpSpecialPeriod[] {
  for (const day of days) {
    const problem = specialDayProblem(day);
    if (problem) throw new Error(`${day.date} ${day.opens}-${day.closes} ${problem}, so it cannot be sent as Business Profile special hours.`);
  }
  const date = (iso: string): GbpDate => {
    const [year, month, day] = iso.split("-").map(Number) as [number, number, number];
    return { year, month, day };
  };
  const time = (value: string): GbpTime => {
    const [h, m] = value.split(":").map(Number) as [number, number];
    return { hours: h, ...(m ? { minutes: m } : {}) };
  };
  return days.map((d) =>
    d.closed
      ? { startDate: date(d.date), endDate: date(d.date), closed: true }
      : { startDate: date(d.date), endDate: date(d.date), openTime: time(d.opens!), closeTime: time(d.closes!) },
  );
}

/** "2026-12-24 10:00-15:00; 2026-12-25 closed", the form used in the locations file. */
export function specialHoursText(days: SpecialDay[]): string {
  return days.map((d) => (d.closed ? `${d.date} closed` : `${d.date} ${d.opens}-${d.closes}`)).join("; ");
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

export type SyncField = "phone" | "website" | "hours" | "special-hours" | "address";

/** One special day, on one or both sides, in the form used in the special_hours column. */
export interface SpecialDayChange {
  date: string;
  /** "closed" or "10:00-15:00" as the data has it. Empty when the data does not have the date. */
  ours: string;
  /** The same for the listing now. Empty when the listing does not have the date. */
  theirs: string;
}

/** A day that one Business Profile period on its own date cannot hold. */
export interface UnsendableDay {
  side: "data" | "listing";
  /** "2026-12-31 20:00-02:00", or "2026-12-31 20:00 to 2027-01-01 02:00" for a listing period that ends the next day. */
  text: string;
  /** Why, in words: "runs past midnight", "ends on the next day". */
  why: string;
}

/**
 * What a special-hours update would do to the listing. It travels with the difference, together
 * with what it was computed from, so buildPatch can check it still holds before anything is sent.
 */
export interface SpecialHoursComparison {
  /** The date the comparison was made for. */
  today: string;
  /** The first date compared and sent: `today`, so past dates are never sent. */
  from: string;
  /** The listing's special hour periods as they were read. */
  listing: GbpSpecialPeriod[];
  /** On the listing, not in the data. The update deletes these from the listing. */
  removed: SpecialDayChange[];
  /** In the data, not on the listing. */
  added: SpecialDayChange[];
  /** On both, with different hours, or closed on one side only. */
  changed: SpecialDayChange[];
  /** Days on either side that the update cannot send or replace correctly. While there are any, special hours are not sent. */
  unsendable: UnsendableDay[];
}

export interface FieldDiff {
  field: SyncField;
  /** What the data says, in readable form. */
  ours: string;
  /** What the listing says now. */
  theirs: string;
  /** Special hours only: the comparison day by day. */
  days?: SpecialHoursComparison;
}

/** Each date from `from` on with its hours as text. A listing can hold two periods on one date. */
function byDate(days: SpecialDay[], from: string): Map<string, string> {
  const dates = new Map<string, string[]>();
  for (const day of upcomingSpecialHours(days, from)) {
    dates.set(day.date, [...(dates.get(day.date) ?? []), day.closed ? "closed" : `${day.opens}-${day.closes}`]);
  }
  return new Map([...dates].map(([date, texts]) => [date, texts.sort().join(", ")]));
}

/**
 * Compare the data's special days with the listing's periods, date by date.
 *
 * Comparison and outbound updates start at `today` (in `site.timeZone`), so past dates are
 * never sent to Google. An active overnight period on the listing that started yesterday and
 * ends on or after `today` still holds the update back so it is not replaced mid-window.
 */
export function compareSpecialHours(ours: SpecialDay[], listing: GbpSpecialPeriod[], today: string): SpecialHoursComparison {
  const from = today;
  const yesterday = dayBefore(today);
  const data = byDate(ours, from);
  const theirs = byDate(fromGbpSpecialHours(listing), from);
  const comparison: SpecialHoursComparison = { today, from, listing: structuredClone(listing), removed: [], added: [], changed: [], unsendable: [] };
  for (const date of [...new Set([...data.keys(), ...theirs.keys()])].sort()) {
    const day = { date, ours: data.get(date) ?? "", theirs: theirs.get(date) ?? "" };
    if (!data.has(date)) comparison.removed.push(day);
    else if (!theirs.has(date)) comparison.added.push(day);
    else if (day.ours !== day.theirs) comparison.changed.push(day);
  }
  for (const day of upcomingSpecialHours(ours, from)) {
    const why = specialDayProblem(day);
    if (why) comparison.unsendable.push({ side: "data", text: `${day.date} ${day.opens}-${day.closes}`, why });
  }
  for (const period of listing) {
    const start = isoDate(period.startDate);
    if (start >= from) {
      const why = listingPeriodProblem(period);
      if (why) comparison.unsendable.push({ side: "listing", text: periodText(period), why });
    } else if (!period.closed && start === yesterday && period.endDate && isoDate(period.endDate) >= from) {
      comparison.unsendable.push({ side: "listing", text: periodText(period), why: "ends on the next day" });
    }
  }
  return comparison;
}

/** A URL reduced to what matters for comparison: lower-case, no fragment, no trailing slash on the path. */
function comparableUrl(url: string | undefined, keepQuery: boolean): string {
  const [beforeHash = ""] = (url ?? "").split("#");
  const [path = "", query = ""] = beforeHash.split("?");
  return `${path.replace(/\/+$/, "").toLowerCase()}${keepQuery && query ? `?${query}` : ""}`;
}
/** Street first, then the unit, which is the order Business Profile uses and the import reads. */
const addressLines = (l: Location) => [l.street, ...(l.unit ? [l.unit] : [])];
const flatAddress = (a: GbpLocation["storefrontAddress"]) =>
  [(a?.addressLines ?? []).join(", "), a?.locality, a?.administrativeArea, a?.postalCode, a?.regionCode].filter(Boolean).join(", ");

/** The link the listing should carry: the location's own page, with any tracking parameters you configured. */
export function listingWebsite(pageUrl: string, params: string): string {
  return params ? `${pageUrl}?${params.replace(/^\?/, "")}` : pageUrl;
}

/** Where a listing differs from its row. Only fields this tool can write are compared. */
export function diffListing(location: Location, listing: GbpLocation, pageUrl: string, websiteParams = "", today = "0000-00-00"): FieldDiff[] {
  const diffs: FieldDiff[] = [];
  const theirPhone = normalizePhone(listing.phoneNumbers?.primaryPhone ?? "", location.country) ?? listing.phoneNumbers?.primaryPhone ?? "";
  if (!samePhone(theirPhone, location.phone)) diffs.push({ field: "phone", ours: location.phone, theirs: theirPhone || "(none)" });

  // With tracking parameters configured, the listing must carry exactly those. Without
  // them, any query string on the listing's link is left alone.
  const wanted = listingWebsite(pageUrl, websiteParams);
  const strict = websiteParams !== "";
  if (comparableUrl(listing.websiteUri, strict) !== comparableUrl(wanted, strict)) {
    diffs.push({ field: "website", ours: wanted, theirs: listing.websiteUri ?? "(none)" });
  }
  if (location.status === "open") {
    const ours = hoursText(location.hours);
    const theirs = hoursText(fromGbpHours(listing.regularHours?.periods));
    if (ours !== theirs) diffs.push({ field: "hours", ours, theirs: listing.regularHours?.periods ? theirs : "(none)" });
  }
  if (location.status === "open") {
    // Old holidays on either side are noise. compareSpecialHours says where "old" begins.
    const days = compareSpecialHours(location.specialHours, listing.specialHours?.specialHourPeriods ?? [], today);
    if (days.removed.length + days.added.length + days.changed.length > 0) {
      const ours = specialHoursText(upcomingSpecialHours(location.specialHours, days.from));
      const theirs = specialHoursText(upcomingSpecialHours(fromGbpSpecialHours(days.listing), days.from));
      diffs.push({ field: "special-hours", ours: ours || "(none)", theirs: theirs || "(none)", days });
    }
  }
  const oursAddress = [...addressLines(location), location.city, location.region, location.postalCode, location.country].join(", ");
  const theirsAddress = flatAddress(listing.storefrontAddress);
  // Compared part by part and without regard to order, so "Unit 4, 12 Main St" equals "12 Main St, Unit 4".
  const parts = (value: string) => value.split(",").map((part) => part.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "")).filter(Boolean).sort().join("|");
  if (parts(oursAddress) !== parts(theirsAddress)) diffs.push({ field: "address", ours: oursAddress, theirs: theirsAddress || "(none)" });
  return diffs;
}

export interface ListingPatch {
  updateMask: string;
  body: Partial<GbpLocation>;
}

/** Why a location's special hours are not sent this time. */
export type SpecialHoursHold =
  | { reason: "unsendable"; days: UnsendableDay[] }
  | { reason: "removals"; removed: SpecialDayChange[] }
  | { reason: "removals-changed"; removed: SpecialDayChange[]; approved: string[] };

/**
 * Whether a location's special-hours update may be sent. Returns why it is held back, or null
 * when it may go, when special hours are not among the chosen fields, or when they do not differ.
 *
 * It throws when the difference carries no comparison, or when the comparison no longer matches
 * the row and the date given now (made for another row or day, or edited since). Either way
 * nobody has seen what the update would delete. An approval does not skip this.
 *
 * Held back, in this order:
 * - "unsendable": a day on either side that one period on its own date cannot hold. Always held.
 * - "removals": a listing day the data does not have, with no approval.
 * - "removals-changed": `approvedRemovals` is not exactly the set of dates the update would
 *   remove now. A new removal, or an approved date that is no longer one, needs a fresh review.
 */
export function specialHoursHold(location: Location, diffs: FieldDiff[], fields: SyncField[], today: string, approvedRemovals: string[] = []): SpecialHoursHold | null {
  const diff = diffs.find((d) => d.field === "special-hours");
  if (!diff || !fields.includes("special-hours")) return null;
  if (!diff.days) throw new Error("The special-hours difference has no day-by-day comparison. Make it with diffListing.");
  if (diff.days.today !== today) throw new Error(`The special-hours comparison for ${location.id} was made for ${diff.days.today}, not ${today}. Make the difference again.`);
  const current = compareSpecialHours(location.specialHours, diff.days.listing, today);
  if (!isDeepStrictEqual(current, diff.days)) throw new Error(`The special-hours comparison for ${location.id} no longer matches its holiday hours. Make the difference again.`);
  if (current.unsendable.length > 0) return { reason: "unsendable", days: current.unsendable };
  const removing = current.removed.map((d) => d.date);
  const approved = [...new Set(approvedRemovals)].sort();
  if (approved.length === 0) return removing.length === 0 ? null : { reason: "removals", removed: current.removed };
  return isDeepStrictEqual(removing, approved) ? null : { reason: "removals-changed", removed: current.removed, approved };
}

/**
 * The PATCH that makes the listing agree with the row, for the chosen fields.
 * Two fields are only included when asked for by name. The address, because Google may
 * ask the business to verify again after an address change. Special hours, because the
 * update replaces every special day on the listing, including ones the data does not have.
 * Special hours are also left out while specialHoursHold holds them back, and the checks it
 * makes can throw. `approvedRemovals` are this location's approved dates. Other fields are unaffected.
 */
export function buildPatch(location: Location, diffs: FieldDiff[], fields: SyncField[], pageUrl: string, websiteParams = "", today = "0000-00-00", approvedRemovals: string[] = []): ListingPatch | null {
  const body: Partial<GbpLocation> = {};
  const mask: string[] = [];
  const held = specialHoursHold(location, diffs, fields, today, approvedRemovals) !== null;
  for (const diff of diffs) {
    if (!fields.includes(diff.field)) continue;
    if (diff.field === "special-hours" && held) continue;
    if (diff.field === "phone") {
      body.phoneNumbers = { primaryPhone: location.phone };
      mask.push("phoneNumbers");
    } else if (diff.field === "website") {
      body.websiteUri = listingWebsite(pageUrl, websiteParams);
      mask.push("websiteUri");
    } else if (diff.field === "hours") {
      body.regularHours = { periods: toGbpHours(location.hours) };
      mask.push("regularHours");
    } else if (diff.field === "special-hours") {
      // This replaces every special day on the listing with the data's days from today onward.
      body.specialHours = { specialHourPeriods: toGbpSpecialHours(upcomingSpecialHours(location.specialHours, today)) };
      mask.push("specialHours");
    } else {
      body.storefrontAddress = {
        regionCode: location.country,
        postalCode: location.postalCode,
        administrativeArea: location.region,
        locality: location.city,
        addressLines: addressLines(location),
      };
      mask.push("storefrontAddress");
    }
  }
  return mask.length > 0 ? { updateMask: mask.join(","), body } : null;
}

/**
 * Read the value of --allow-removals: "van-kits=2027-01-02,van-mtp=2027-01-03". One location id
 * and one date per pair, as many pairs as needed. Throws on anything else.
 */
export function parseRemovalApprovals(text: string): Map<string, string[]> {
  const approvals = new Map<string, string[]>();
  for (const raw of text.split(",")) {
    const pair = raw.trim();
    const match = /^([^=\s]+)=(\S+)$/.exec(pair);
    if (!match || !isIsoDate(match[2]!)) throw new Error(`cannot read "${pair}" in --allow-removals (expected location-id=2027-01-02)`);
    const id = match[1]!;
    approvals.set(id, [...new Set([...(approvals.get(id) ?? []), match[2]!])].sort());
  }
  return approvals;
}

/** Approvals that cannot be tied to exactly one listing in this run. Any of them stops the run before anything is sent. */
export function approvalProblems(approvals: Map<string, string[]>, matched: { location: Location; listing: GbpLocation }[], listings: GbpLocation[]): string[] {
  const problems: string[] = [];
  for (const id of approvals.keys()) {
    const pair = matched.find((m) => m.location.id === id);
    if (!pair) {
      problems.push(`${id} is not matched to a listing in this run, so removals cannot be approved for it.`);
      continue;
    }
    const byStoreCode = listings.filter((g) => g.storeCode === id);
    const placeId = pair.location.placeId;
    const candidates = byStoreCode.length > 0 ? byStoreCode : listings.filter((g) => placeId !== undefined && g.metadata?.placeId === placeId);
    if (candidates.length > 1) problems.push(`${id} matches ${candidates.length} listings (${candidates.map((g) => g.name).join(", ")}), so removals cannot be approved for it. Give each listing its own store code.`);
  }
  return problems;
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
    special_hours: specialHoursText(upcomingSpecialHours(fromGbpSpecialHours(listing.specialHours?.specialHourPeriods), today)),
    place_id: listing.metadata?.placeId ?? "",
    verified_on: today,
    review_by: "",
  };
}
