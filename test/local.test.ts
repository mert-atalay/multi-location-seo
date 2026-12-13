import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  approvalProblems,
  buildPatch,
  compareSpecialHours,
  diffListing,
  fromGbpSpecialHours,
  listingToRow,
  parseRemovalApprovals,
  specialHoursHold,
  toGbpHours,
  toGbpSpecialHours,
  type GbpLocation,
  type GbpSpecialPeriod,
  type ListingPatch,
  type SyncField,
} from "../engine/adapters/businessProfile";
import { dataForSeoProvider, placesProvider } from "../engine/adapters/gridProviders";
import { networkFindings } from "../engine/adapters/places";
import type { Fetch } from "../engine/adapters/searchConsole";
import { evaluate, gridHtml, gridMarkdown, gridPoints, historyKey, improvement, leaders, runGrid, sisterMap, summarize, syntheticProvider, type GridProvider } from "../engine/grid";
import { haversineKm } from "../engine/geo";
import { parseHours, parseSpecialHours, specialHoursSchema, upcomingSpecialHours } from "../engine/hours";
import { pageSchema } from "../engine/jsonld";
import { auditLivePage, hoursFromSchema, liveUrl } from "../engine/live";
import { displayPhone } from "../engine/load";
import { createServer } from "../engine/mcp";
import { ids } from "../engine/plan";
import { dayBefore } from "../engine/text";
import { TODAY, makeConfig, makeDataset, makeLocation, makeService, makeSite } from "./helpers";

function mockFetch(responses: { status?: number; json?: unknown; text?: string }[]) {
  const calls: { url: string; headers: Record<string, string>; body: unknown }[] = [];
  const fetcher: Fetch = async (url, init) => {
    calls.push({ url, headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, json: {} };
    const status = next.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => next.json, text: async () => next.text ?? JSON.stringify(next.json) };
  };
  return { fetcher, calls };
}

// ---- holiday hours -----------------------------------------------------------

test("holiday hours: parsed, sorted, and only upcoming days are used", () => {
  const days = parseSpecialHours("2026-12-25 closed; 2026-12-24 09:00-15:00; 2026-09-07 closed");
  assert.deepEqual(days.map((d) => d.date), ["2026-09-07", "2026-12-24", "2026-12-25"]);
  assert.deepEqual(upcomingSpecialHours(days, TODAY).map((d) => d.date), ["2026-12-24", "2026-12-25"]);
  assert.throws(() => parseSpecialHours("Dec 25 closed"), /cannot read/);
  assert.throws(() => parseSpecialHours("2026-12-25 closed; 2026-12-25 09:00-12:00"), /twice/);
  assert.throws(() => parseSpecialHours("2026-12-24 9-3"), /cannot read times/);
  const schema = specialHoursSchema(days.slice(1)) as { validFrom: string; opens: string; closes: string }[];
  assert.deepEqual(schema[0], { "@type": "OpeningHoursSpecification", validFrom: "2026-12-24", validThrough: "2026-12-24", opens: "09:00", closes: "15:00" } as never);
  assert.equal(`${schema[1]!.opens}-${schema[1]!.closes}`, "00:00-00:00", "a closed day is written the way Google documents it");
});

test("holiday hours: in the page's structured data while upcoming, gone once past", () => {
  const location = makeLocation({ id: "a", specialHours: parseSpecialHours("2026-12-25 closed") });
  const node = (today: string) => {
    const site = makeSite(makeDataset({ locations: [location] }), makeConfig(), today);
    return (pageSchema(site, site.pageById.get(ids.location("a"))!) as { "@graph": Record<string, unknown>[] })["@graph"].find((n) => n["@type"] === "BikeStore")!;
  };
  assert.ok("specialOpeningHoursSpecification" in node("2026-12-01"));
  assert.ok(!("specialOpeningHoursSpecification" in node("2026-12-26")));
});

test("holiday hours: compared with the listing, and pushed only when asked for by name", () => {
  const days = parseSpecialHours("2026-12-24 10:00-15:00; 2026-12-25 closed");
  assert.deepEqual(fromGbpSpecialHours(toGbpSpecialHours(days)), days);
  const location = makeLocation({ id: "a", phone: "+16045550142", street: "1 Main St", city: "Vancouver", region: "BC", postalCode: "V6K 2H4", hours: parseHours("Mo-Fr 09:00-18:00"), specialHours: days });
  const listing: GbpLocation = {
    name: "locations/1",
    storeCode: "a",
    phoneNumbers: { primaryPhone: "+16045550142" },
    websiteUri: "https://x.example/a/",
    regularHours: { periods: toGbpHours(location.hours) },
    storefrontAddress: { regionCode: "CA", postalCode: "V6K 2H4", administrativeArea: "BC", locality: "Vancouver", addressLines: ["1 Main St"] },
    specialHours: { specialHourPeriods: toGbpSpecialHours(parseSpecialHours("2026-12-25 closed; 2026-01-01 closed")) },
  };
  const diffs = diffListing(location, listing, "https://x.example/a/", "", TODAY);
  assert.deepEqual(diffs.map((d) => d.field), ["special-hours"]);
  assert.equal(diffs[0]!.theirs, "2026-12-25 closed", "the listing's past holiday is ignored");
  assert.equal(buildPatch(location, diffs, ["phone", "website", "hours"], "https://x.example/a/", "", TODAY), null);
  const patch = buildPatch(location, diffs, ["special-hours"], "https://x.example/a/", "", TODAY)!;
  assert.equal(patch.updateMask, "specialHours");
  assert.equal(patch.body.specialHours!.specialHourPeriods!.length, 2);
  assert.equal(listingToRow(listing, "Testco", TODAY).special_hours, "2026-12-25 closed");
});

// A row and its listing that agree on everything but holiday hours, unless `over` says otherwise.
const PAGE = "https://x.example/a/";
function holidaySync(data: string, onListing: string | GbpSpecialPeriod[], over: Partial<GbpLocation> = {}, today = TODAY) {
  const location = makeLocation({ id: "a", phone: "+16045550142", street: "1 Main St", city: "Vancouver", region: "BC", postalCode: "V6K 2H4", hours: parseHours("Mo-Fr 09:00-18:00"), specialHours: parseSpecialHours(data) });
  const periods = typeof onListing === "string" ? toGbpSpecialHours(parseSpecialHours(onListing)) : onListing;
  const listing: GbpLocation = {
    name: "locations/1",
    storeCode: "a",
    phoneNumbers: { primaryPhone: "+16045550142" },
    websiteUri: PAGE,
    regularHours: { periods: toGbpHours(location.hours) },
    storefrontAddress: { regionCode: "CA", postalCode: "V6K 2H4", administrativeArea: "BC", locality: "Vancouver", addressLines: ["1 Main St"] },
    ...(periods.length > 0 ? { specialHours: { specialHourPeriods: periods } } : {}),
    ...over,
  };
  const diffs = diffListing(location, listing, PAGE, "", today);
  const days = diffs.find((d) => d.field === "special-hours")?.days;
  const hold = (approved: string[] = [], fields: SyncField[] = ["special-hours"]) => specialHoursHold(location, diffs, fields, today, approved);
  const patch = (fields: SyncField[], approved: string[] = []) => buildPatch(location, diffs, fields, PAGE, "", today, approved);
  // The comparison without what it was computed from, for short assertions.
  const changes = days && { removed: days.removed, added: days.added, changed: days.changed, unsendable: days.unsendable };
  return { location, diffs, days, changes, hold, patch };
}
const sentDays = (patch: ListingPatch | null) => fromGbpSpecialHours(patch?.body.specialHours?.specialHourPeriods).map((d) => d.date);
const none = { removed: [], added: [], changed: [], unsendable: [] };
/** A listing period written out in full, as Google can return one that ends on the next day. */
const period = (start: string, opens: string, end: string, closes: string): GbpSpecialPeriod => {
  const date = (iso: string) => ({ year: Number(iso.slice(0, 4)), month: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) });
  const time = (hhmm: string) => ({ hours: Number(hhmm.slice(0, 2)), minutes: Number(hhmm.slice(3, 5)) });
  return { startDate: date(start), endDate: date(end), openTime: time(opens), closeTime: time(closes) };
};

test("holiday hours: a listing day the data lacks is a removal, and holds the update back until that date is approved", () => {
  const { diffs, changes, hold, patch } = holidaySync("2026-12-25 closed", "2026-12-25 closed; 2027-01-01 closed");
  assert.deepEqual(diffs.map((d) => d.field), ["special-hours"]);
  assert.deepEqual(changes, { ...none, removed: [{ date: "2027-01-01", ours: "", theirs: "closed" }] });
  assert.deepEqual(hold(), { reason: "removals", removed: [{ date: "2027-01-01", ours: "", theirs: "closed" }] });
  assert.equal(patch(["special-hours"]), null, "without an approval nothing is sent");
  assert.equal(hold(["2027-01-01"]), null);
  const approved = patch(["special-hours"], ["2027-01-01"])!;
  assert.equal(approved.updateMask, "specialHours");
  assert.deepEqual(sentDays(approved), ["2026-12-25"], "approved, the update goes and the listing loses 2027-01-01");
  assert.equal(hold([], ["phone", "website", "hours"]), null, "out of scope, nothing is held back");
});

test("holiday hours: an approval counts only while it names exactly the days that would be removed now", () => {
  const { hold, patch } = holidaySync("2026-12-25 closed", "2026-12-25 closed; 2027-01-01 closed; 2027-01-02 closed");
  const changed = (approved: string[]) => ({ reason: "removals-changed", approved, removed: [{ date: "2027-01-01", ours: "", theirs: "closed" }, { date: "2027-01-02", ours: "", theirs: "closed" }] });
  assert.deepEqual(hold(["2027-01-01"]), changed(["2027-01-01"]), "a removal appeared that was not approved");
  assert.deepEqual(hold(["2027-01-01", "2027-01-02", "2027-01-03"]), changed(["2027-01-01", "2027-01-02", "2027-01-03"]), "an approved date is not a removal");
  assert.equal(patch(["special-hours"], ["2027-01-01"]), null);
  assert.deepEqual(sentDays(patch(["special-hours"], ["2027-01-02", "2027-01-01"])), ["2026-12-25"]);
  const fixed = holidaySync("2026-12-25 closed; 2027-01-01 closed; 2027-02-02 closed", "2026-12-25 closed; 2027-01-01 closed");
  assert.equal(fixed.hold(), null, "only an addition, nothing to approve");
  assert.equal(fixed.hold(["2027-01-01"])?.reason, "removals-changed", "an approval that no longer matches anything still holds");
});

test("holiday hours: a day only the data has is an addition and is sent as before", () => {
  const { changes, patch } = holidaySync("2026-12-24 10:00-15:00; 2026-12-25 closed", "2026-12-25 closed");
  assert.deepEqual(changes, { ...none, added: [{ date: "2026-12-24", ours: "10:00-15:00", theirs: "" }] });
  assert.deepEqual(sentDays(patch(["special-hours"])), ["2026-12-24", "2026-12-25"]);
});

test("holiday hours: different hours or closed state on the same day are changes and are sent as before", () => {
  // The listing splits New Year's Eve into two periods; the data has one.
  const split = toGbpSpecialHours([...parseSpecialHours("2026-12-31 13:00-16:00"), ...parseSpecialHours("2026-12-31 10:00-12:00")]);
  const { changes, patch } = holidaySync("2026-12-24 10:00-15:00; 2026-12-25 closed; 2026-12-31 10:00-16:00", [...toGbpSpecialHours(parseSpecialHours("2026-12-24 10:00-17:00; 2026-12-25 10:00-14:00")), ...split]);
  assert.deepEqual(changes, {
    ...none,
    changed: [
      { date: "2026-12-24", ours: "10:00-15:00", theirs: "10:00-17:00" },
      { date: "2026-12-25", ours: "closed", theirs: "10:00-14:00" },
      { date: "2026-12-31", ours: "10:00-16:00", theirs: "10:00-12:00, 13:00-16:00" },
    ],
  });
  assert.deepEqual(sentDays(patch(["special-hours"])), ["2026-12-24", "2026-12-25", "2026-12-31"]);
});

test("holiday hours: past days including yesterday are ignored and never sent; today and future count", () => {
  const { diffs } = holidaySync("2025-12-26 closed; 2026-11-27 closed; 2026-12-25 closed", "2026-01-01 closed; 2026-11-27 closed; 2026-12-25 closed");
  assert.deepEqual(diffs, [], "2026-11-27 is yesterday relative to TODAY (2026-11-28), and both sides agree on 2026-12-25");
  const recent = compareSpecialHours(parseSpecialHours("2025-12-26 closed"), toGbpSpecialHours(parseSpecialHours("2026-11-27 closed; 2026-11-28 closed")), TODAY);
  assert.equal(recent.from, "2026-11-28");
  assert.deepEqual(recent.removed.map((d) => d.date), ["2026-11-28"], "yesterday is ignored; today still counts");
  const { patch } = holidaySync("2026-11-27 closed; 2026-12-25 closed", "2026-11-27 closed");
  assert.deepEqual(sentDays(patch(["special-hours"])), ["2026-12-25"], "past days including yesterday are never sent");
});

test("holiday hours: a listing with no holiday days only gains days", () => {
  const { diffs, days, patch } = holidaySync("2026-12-24 10:00-15:00; 2026-12-25 closed", "");
  assert.equal(diffs[0]!.theirs, "(none)");
  assert.deepEqual(days!.removed, []);
  assert.deepEqual(days!.added.map((d) => d.date), ["2026-12-24", "2026-12-25"]);
  assert.deepEqual(sentDays(patch(["special-hours"])), ["2026-12-24", "2026-12-25"]);
});

test("holiday hours: data with no holiday days would empty the listing, so the update is held back", () => {
  const { diffs, days, patch } = holidaySync("", "2026-12-25 closed; 2027-01-01 closed");
  assert.equal(diffs[0]!.ours, "(none)");
  assert.deepEqual(days!.removed.map((d) => d.date), ["2026-12-25", "2027-01-01"]);
  assert.equal(patch(["special-hours"]), null);
  assert.equal(patch(["special-hours"], ["2026-12-25"]), null, "approving one of the two is not enough");
  const approved = patch(["special-hours"], ["2026-12-25", "2027-01-01"])!;
  assert.equal(approved.updateMask, "specialHours");
  assert.deepEqual(approved.body.specialHours, { specialHourPeriods: [] }, "approved, it clears every holiday day on the listing");
});

test("holiday hours: when they are held back, the location's other fields still sync", () => {
  const { diffs, patch } = holidaySync("2026-12-25 closed", "2026-12-25 closed; 2027-01-01 closed", {
    phoneNumbers: { primaryPhone: "+1 604-555-9999" },
    regularHours: { periods: toGbpHours(parseHours("Mo-Fr 09:00-17:00")) },
  });
  assert.deepEqual(diffs.map((d) => d.field), ["phone", "hours", "special-hours"]);
  const held = patch(["phone", "hours", "special-hours"])!;
  assert.equal(held.updateMask, "phoneNumbers,regularHours");
  assert.equal(held.body.phoneNumbers?.primaryPhone, "+16045550142");
  assert.ok(!("specialHours" in held.body));
  assert.equal(patch(["phone", "hours", "special-hours"], ["2027-01-01"])!.updateMask, "phoneNumbers,regularHours,specialHours");
});

test("holiday hours: a day past midnight or open a full 24 hours is held, never sent on the wrong date", () => {
  for (const day of ["2026-12-31 20:00-02:00", "2026-12-31 21:00-12:30", "2026-12-31 00:00-24:00"]) {
    const { changes, hold, patch } = holidaySync(`2026-12-25 closed; ${day}`, "2026-12-25 closed", { phoneNumbers: { primaryPhone: "+1 604-555-9999" } });
    assert.deepEqual(changes!.unsendable.map((d) => `${d.side} ${d.text}`), [`data ${day}`], day);
    assert.equal(hold()?.reason, "unsendable", day);
    assert.equal(patch(["phone", "special-hours"], ["2026-12-31"])!.updateMask, "phoneNumbers", `${day}: an approval does not waive it, and the phone still goes`);
  }
  assert.throws(() => toGbpSpecialHours(parseSpecialHours("2026-12-31 20:00-02:00")), /runs past midnight/);
  assert.throws(() => toGbpSpecialHours(parseSpecialHours("2026-12-31 00:00-24:00")), /full 24 hours/);
  // Closing at midnight fits on one date: Google takes 24:00 as the end of the day.
  const { hold, patch } = holidaySync("2026-12-31 18:00-24:00; 2027-01-01 00:00-23:59", "");
  assert.equal(hold(), null);
  const sent = patch(["special-hours"])!.body.specialHours!.specialHourPeriods!;
  assert.deepEqual(sent[0]!.closeTime, { hours: 24 });
  assert.deepEqual(sent[0]!.endDate, sent[0]!.startDate);
});

test("holiday hours: a listing period from yesterday that ends this morning holds the update, across month and year ends", () => {
  // Dec 31 20:00 to Jan 1 02:00 may still be in effect on Jan 1; an unrelated Jan 10 day must not replace it.
  const newYear = holidaySync("2027-01-10 closed", [period("2026-12-31", "20:00", "2027-01-01", "02:00")], {}, "2027-01-01");
  assert.equal(newYear.days!.from, "2027-01-01");
  assert.deepEqual(newYear.changes!.unsendable, [{ side: "listing", text: "2026-12-31 20:00 to 2027-01-01 02:00", why: "ends on the next day" }]);
  assert.equal(newYear.hold(["2026-12-31"])?.reason, "unsendable", "approving its removal does not waive it");
  assert.equal(newYear.patch(["special-hours"], ["2026-12-31"]), null);

  const monthEnd = holidaySync("2027-02-10 closed", [period("2027-01-31", "20:00", "2027-02-01", "02:00")], {}, "2027-02-01");
  assert.equal(monthEnd.hold()?.reason, "unsendable");

  // Two days later the period is over, and the addition goes.
  const later = holidaySync("2027-01-10 closed", [period("2026-12-31", "20:00", "2027-01-01", "02:00")], {}, "2027-01-02");
  assert.deepEqual(later.changes, { ...none, added: [{ date: "2027-01-10", ours: "closed", theirs: "" }] });
  assert.deepEqual(sentDays(later.patch(["special-hours"])), ["2027-01-10"]);

  // A closed day ignores its end date, so it is not a problem.
  const closed = holidaySync("2027-01-10 closed", [{ ...period("2027-01-05", "00:00", "2027-01-06", "00:00"), closed: true }]);
  assert.equal(closed.hold()?.reason, "removals");
  assert.deepEqual([dayBefore("2027-01-01"), dayBefore("2026-03-01"), dayBefore("2028-03-01"), dayBefore("0000-00-00")], ["2026-12-31", "2026-02-28", "2028-02-29", "0000-00-00"]);
});

test("holiday hours: a comparison made for another row, another day or edited since is refused", () => {
  // A clean comparison: Dec 25 and Jan 1 on both sides, and Feb 2 to add.
  const { location, diffs, changes } = holidaySync("2026-12-25 closed; 2027-01-01 closed; 2027-02-02 closed", "2026-12-25 closed; 2027-01-01 closed");
  assert.deepEqual(changes, { ...none, added: [{ date: "2027-02-02", ours: "closed", theirs: "" }] });
  // The row then changes to Dec 25 only. Reusing the old comparison must not send a Dec 25-only list.
  const changedRow = { ...location, specialHours: parseSpecialHours("2026-12-25 closed") };
  assert.throws(() => buildPatch(changedRow, diffs, ["special-hours"], PAGE, "", TODAY), /no longer matches/);
  assert.throws(() => buildPatch(changedRow, diffs, ["special-hours"], PAGE, "", TODAY, ["2027-01-01"]), /no longer matches/, "an approval does not skip the check");
  assert.throws(() => buildPatch(location, diffs, ["special-hours"], PAGE, "", "2026-12-01"), /made for 2026-11-28/);
  const edited = diffs.map((d) => (d.days ? { ...d, days: { ...d.days, added: [] } } : d));
  assert.throws(() => buildPatch(location, edited, ["special-hours"], PAGE, "", TODAY), /no longer matches/);
  assert.equal(buildPatch(changedRow, diffs, ["phone"], PAGE, "", TODAY), null, "out of scope, nothing to check");
});

test("holiday hours: a difference without the day-by-day comparison is refused, approved or not", () => {
  const { location } = holidaySync("2026-12-25 closed", "");
  const handMade = [{ field: "special-hours" as const, ours: "2026-12-25 closed", theirs: "2026-12-25 closed; 2027-01-01 closed" }];
  assert.throws(() => buildPatch(location, handMade, ["special-hours"], PAGE, "", TODAY), /day-by-day comparison/);
  assert.throws(() => buildPatch(location, handMade, ["special-hours"], PAGE, "", TODAY, ["2027-01-01"]), /day-by-day comparison/);
  assert.equal(buildPatch(location, handMade, ["hours"], PAGE, "", TODAY), null);
});

test("holiday hours: removal approvals are read strictly and must point at one listing in the run", () => {
  assert.deepEqual([...parseRemovalApprovals("van-kits=2027-01-03, van-kits=2027-01-02,van-mtp=2027-01-03,van-kits=2027-01-02")], [["van-kits", ["2027-01-02", "2027-01-03"]], ["van-mtp", ["2027-01-03"]]]);
  for (const bad of ["", "van-kits", "van-kits=", "van-kits=Jan 2", "van-kits=2027-02-30", "=2027-01-02"]) assert.throws(() => parseRemovalApprovals(bad), /cannot read/, bad);
  const a = makeLocation({ id: "a" });
  const b = makeLocation({ id: "b", placeId: "ChIJ-b" });
  const listings: GbpLocation[] = [{ name: "locations/1", storeCode: "a" }, { name: "locations/2", metadata: { placeId: "ChIJ-b" } }, { name: "locations/3", metadata: { placeId: "ChIJ-b" } }];
  const matched = [{ location: a, listing: listings[0]! }, { location: b, listing: listings[1]! }];
  assert.deepEqual(approvalProblems(parseRemovalApprovals("a=2027-01-01"), matched, listings), []);
  assert.match(approvalProblems(parseRemovalApprovals("b=2027-01-01"), matched, listings).join(), /matches 2 listings/);
  assert.match(approvalProblems(parseRemovalApprovals("c=2027-01-01"), matched, listings).join(), /c is not matched to a listing in this run/);
  assert.match(approvalProblems(parseRemovalApprovals("a=2027-01-01"), matched, [...listings, { name: "locations/4", storeCode: "a" }]).join(), /matches 2 listings/);
});

// ---- listing health ----------------------------------------------------------

test("listings: a weak rating, a thin review count and an odd category stand out against the network", () => {
  const row = (locationId: string, rating: number, reviews: number, category = "Bicycle store") => ({ locationId, name: locationId, status: "OPERATIONAL", category, rating, reviews, differences: 0 });
  const codes = networkFindings([row("a", 4.7, 220), row("b", 4.6, 180), row("c", 3.6, 150), row("d", 4.8, 30), row("e", 4.5, 160, "Sporting goods store")], 4.0).map((f) => `${f.where.split(" ")[0]} ${f.code}`);
  assert.deepEqual(codes.sort(), ["c listing/low-rating", "d listing/few-reviews", "e listing/category"]);
  assert.deepEqual(networkFindings([row("a", 4.7, 5), row("b", 4.6, 3)], 4.0), [], "too few listings or reviews to compare");
});

// ---- rank grid ---------------------------------------------------------------

test("grid: points are evenly spaced around the centre, north first", () => {
  const centre = { lat: 49.2684, lng: -123.168 };
  const points = gridPoints(centre, 5, 1.5);
  assert.equal(points.length, 25);
  assert.ok(haversineKm(points[12]!, centre) < 0.001, "the middle point is the location");
  assert.ok(points[0]!.lat > centre.lat && points[0]!.lng < centre.lng, "the first point is the north-west corner");
  assert.ok(Math.abs(haversineKm(points[0]!, points[1]!) - 1.5) < 0.02);
  assert.ok(Math.abs(haversineKm(points[0]!, points[5]!) - 1.5) < 0.02);
});

test("grid: a cell records the position, the leader and any sister location ahead", () => {
  const sisters = new Map([["me", "Testco One"], ["sis", "Testco Two"]]);
  const results = [{ placeId: "rival", name: "Rival" }, { placeId: "sis", name: "Testco Two" }, { placeId: "me", name: "Testco One" }];
  assert.deepEqual(evaluate(results, "me", sisters), { rank: 3, leader: "Rival", sister: "Testco Two" });
  assert.deepEqual(evaluate(results.slice(2), "me", sisters), { rank: 1 });
  assert.deepEqual(evaluate(results.slice(0, 1), "me", sisters), { rank: null, leader: "Rival" });
  assert.deepEqual(evaluate([], "me", sisters), { rank: null });
});

test("grid: a run is summarised, compared with the last one, and reported", async () => {
  const location = makeLocation({ id: "a", name: "Harbour", placeId: "me" });
  let call = 0;
  const provider: GridProvider = {
    id: "fake",
    label: "fake",
    depth: 20,
    // Positions 1, 2, 3, then absent, in rotation.
    async search() {
      const position = call++ % 4;
      const others = [{ placeId: "r1", name: "Rival One" }, { placeId: "sis", name: "Testco Sister" }, { placeId: "r2", name: "Rival Two" }];
      return position === 3 ? others : [...others.slice(0, position), { placeId: "me", name: "Testco Harbour" }, ...others.slice(position)];
    },
  };
  const sisters = sisterMap([location, makeLocation({ id: "b", name: "Sister", placeId: "sis" })], (l) => l.placeId, "Testco");
  const run = await runGrid(provider, location, "me", "bike shop", 3, 1, sisters);
  const summary = summarize(run);
  assert.deepEqual([summary.points, summary.found, summary.top3], [9, 7, 7]);
  assert.equal(summary.averageRank.toFixed(2), ((1 + 2 + 3 + 21 + 1 + 2 + 3 + 21 + 1) / 9).toFixed(2), "an absent point counts as one below the depth");
  assert.equal(summary.sisterWins, 4, "the sister is ahead wherever the location is third or absent");
  assert.deepEqual(leaders(run)[0], { name: "Rival One", points: 6 });
  const history = { [historyKey(run)]: { date: "2026-10-01", averageRank: summary.averageRank + 2, top3Share: 0.5 } };
  assert.equal(improvement(history, run), 2);
  assert.equal(improvement({}, run), null);
  const meta = { brand: "Testco", provider: "fake", date: TODAY, synthetic: false };
  assert.ok(gridMarkdown([run], meta, history).includes("better by 2.0"));
  const html = gridHtml([run], meta, history);
  assert.ok(html.includes('class="top here') || html.includes(" here"), "the centre cell is marked");
  assert.ok(!html.includes("Synthetic example data"));
});

test("grid: the synthetic demo is repeatable, strongest at the door, and clearly labelled", async () => {
  const locations = [makeLocation({ id: "a", lat: 49.26, lng: -123.16 }), makeLocation({ id: "b", lat: 49.27, lng: -123.1 })];
  const provider = syntheticProvider(locations, "Testco");
  const run = async () => runGrid(provider, locations[0]!, "demo:a", "bike shop", 5, 1.5, sisterMap(locations, (l) => `demo:${l.id}`, "Testco"));
  const [first, second] = [await run(), await run()];
  assert.deepEqual(first.cells, second.cells);
  const centre = first.cells[12]!.rank!;
  const corners = [0, 4, 20, 24].map((i) => first.cells[i]!.rank ?? 21);
  assert.ok(centre <= Math.min(...corners), `centre ${centre} vs corners ${corners}`);
  assert.ok(gridHtml([first], { brand: "Testco", provider: provider.label, date: TODAY, synthetic: true }).includes("Synthetic example data"));
});

test("grid providers: requests are built as each API expects and results keep their order", async () => {
  const places = mockFetch([{ json: { places: [{ id: "p1", displayName: { text: "First" } }, { id: "p2", displayName: { text: "Second" } }] } }]);
  const fromPlaces = await placesProvider(places.fetcher, "KEY", "en", 1.5).search("bike shop", { lat: 49.1, lng: -123.1 });
  assert.deepEqual(fromPlaces, [{ name: "First", placeId: "p1" }, { name: "Second", placeId: "p2" }]);
  assert.equal(places.calls[0]!.url, "https://places.googleapis.com/v1/places:searchText");
  assert.equal(places.calls[0]!.headers["X-Goog-FieldMask"], "places.id,places.displayName");
  assert.deepEqual(places.calls[0]!.body, { textQuery: "bike shop", languageCode: "en", pageSize: 20, locationBias: { circle: { center: { latitude: 49.1, longitude: -123.1 }, radius: 750 } } });

  const items = [{ type: "maps_search", rank_absolute: 2, title: "Second", place_id: "p2" }, { type: "maps_paid_item", rank_absolute: 1, title: "Ad" }, { type: "maps_search", rank_absolute: 1, title: "First", place_id: "p1" }];
  const dfs = mockFetch([{ json: { tasks: [{ status_code: 20000, result: [{ items }] }] } }, { json: { tasks: [{ status_code: 40501, status_message: "Invalid field" }] } }]);
  const provider = dataForSeoProvider(dfs.fetcher, "login", "secret", "en");
  assert.deepEqual((await provider.search("bike shop", { lat: 49.1, lng: -123.1 })).map((r) => r.name), ["First", "Second"]);
  assert.deepEqual(dfs.calls[0]!.body, [{ keyword: "bike shop", language_code: "en", depth: 20, location_coordinate: "49.100000,-123.100000,15z" }]);
  assert.equal(dfs.calls[0]!.headers.authorization, `Basic ${Buffer.from("login:secret").toString("base64")}`);
  await assert.rejects(provider.search("x", { lat: 0, lng: 0 }), /Invalid field/);
});

// ---- live site audit ---------------------------------------------------------

function liveFixture() {
  const location = makeLocation({ id: "a", slug: "harbour", name: "Harbour", street: "12 Dock Road", city: "Vancouver", postalCode: "V6K 2H4", phone: "+16045550142", lat: 49.2684, lng: -123.168, hours: parseHours("Mo-Fr 09:00-18:00; Sa 10:00-16:00") });
  const site = makeSite(makeDataset({ locations: [location] }), makeConfig((c) => { c.live.locationUrl = "https://www.testco.example/stores/{slug}/"; }));
  const url = liveUrl(site, location);
  const html = (schema: object, visible = `Testco Harbour is a bike shop at 12 Dock Road, Vancouver BC V6K 2H4. Call ${displayPhone(location.phone)}.`) =>
    `<html><head><title>Testco Harbour</title><link rel="canonical" href="${url}"><script type="application/ld+json">${JSON.stringify(schema)}</script></head><body><h1>Testco Harbour</h1><p>${visible}</p></body></html>`;
  const goodSchema = {
    "@context": "https://schema.org",
    "@type": "BikeStore",
    name: "Testco Harbour",
    telephone: "(604) 555-0142",
    address: { "@type": "PostalAddress", streetAddress: "12 Dock Road", addressLocality: "Vancouver", postalCode: "V6K2H4" },
    geo: { latitude: 49.2685, longitude: -123.1681 },
    openingHoursSpecification: [
      { dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"], opens: "09:00:00", closes: "18:00:00" },
      { dayOfWeek: "https://schema.org/Saturday", opens: "10:00", closes: "16:00" },
      { validFrom: "2026-12-25", validThrough: "2026-12-25", opens: "00:00", closes: "00:00" },
    ],
  };
  return { location, site, url, html, goodSchema };
}

test("live audit: the URL pattern is filled, and a page that agrees with the data is clean", () => {
  const { location, site, url, html, goodSchema } = liveFixture();
  assert.equal(url, "https://www.testco.example/stores/harbour/");
  assert.deepEqual(auditLivePage(site, location, url, 200, html(goodSchema)), []);
  assert.deepEqual(hoursFromSchema({ openingHours: ["Mo-Fr 09:00-18:00", "Sa 10:00-16:00"] }), location.hours);
  assert.equal(hoursFromSchema({ name: "x" }), null);
});

test("live audit: drift on the page or in its markup is reported field by field", () => {
  const { location, site, url, html, goodSchema } = liveFixture();
  const drifted = {
    ...goodSchema,
    telephone: "+1 604 555 9999",
    address: { ...goodSchema.address, postalCode: "V6K 9Z9" },
    geo: { latitude: 49.3, longitude: -123.168 },
    openingHoursSpecification: [{ dayOfWeek: ["Mo", "Tu", "We", "Th", "Fr"], opens: "09:00", closes: "17:00" }],
  };
  const findings = auditLivePage(site, location, url, 200, html(drifted, "12 Dock Road, Vancouver. Call us.").replace(url, "https://www.testco.example/"));
  const codes = findings.map((f) => f.code).sort();
  assert.deepEqual(codes, ["ai/no-answer-passage", "live/canonical", "live/fact-not-visible", "live/fact-not-visible", "live/schema-hours", "live/schema-mismatch", "live/schema-mismatch", "live/schema-mismatch"]);
  assert.ok(findings.find((f) => f.code === "live/schema-hours")!.message.includes("Sa 10:00-16:00"));
  assert.deepEqual(auditLivePage(site, location, url, 404, "").map((f) => f.code), ["live/unreachable"]);
  const noSchema = auditLivePage(site, location, url, 200, `<html><head><link rel="canonical" href="${url}"></head><body><h1>x</h1>12 Dock Road V6K 2H4 604-555-0142</body></html>`);
  assert.deepEqual(noSchema.map((f) => f.code), ["ai/no-answer-passage", "live/schema-missing"]);
});

// ---- MCP server --------------------------------------------------------------

test("mcp: the server offers only read tools and returns the approved facts", async () => {
  const location = makeLocation({ id: "a", name: "Harbour", phone: "+16045550142", specialHours: parseSpecialHours("2026-12-25 closed") });
  const site = makeSite(makeDataset({ locations: [location, makeLocation({ id: "b" })], services: [makeService("repairs")], offerings: [{ locationId: "a", serviceId: "repairs", priceFrom: 85, row: 2 }] }));
  const { fetcher } = mockFetch([{ status: 404, text: "" }]);
  const server = createServer(() => site, fetcher);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);

  const tools = (await client.listTools()).tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), ["audit_live_page", "check", "get_location", "get_page", "list_locations", "plan"]);
  assert.ok(tools.every((t) => t.annotations?.readOnlyHint === true), "no tool can write");

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: args })) as { content: { text: string }[]; isError?: boolean };
    return { text: result.content[0]!.text, isError: result.isError === true };
  };
  const facts = JSON.parse((await call("get_location", { id: "a" })).text);
  assert.equal(facts.name, "Testco Harbour");
  assert.equal(facts.phone.international, "+16045550142");
  assert.equal(facts.phone.display, "(604) 555-0142");
  assert.deepEqual(facts.holidayHours, [{ date: "2026-12-25", hours: "Closed" }]);
  assert.equal(facts.services[0].priceFrom, 85);
  assert.equal(facts.page.heading, "Testco Harbour");
  assert.ok(facts.structuredData["@graph"].some((n: { "@type": string }) => n["@type"] === "BikeStore"));

  assert.equal(JSON.parse((await call("list_locations")).text).length, 2);
  assert.equal(JSON.parse((await call("check")).text).counts.error, 0);
  assert.ok("pagesByType" in JSON.parse((await call("plan")).text));
  assert.equal(JSON.parse((await call("get_page", { path: "/locations/" })).text).family, "finder");
  assert.ok((await call("get_location", { id: "nope" })).isError);
  assert.ok((await call("get_page", { path: "/nope/" })).isError);
  const audit = JSON.parse((await call("audit_live_page", { id: "a" })).text);
  assert.equal(audit.agreesWithTheData, false);
  assert.equal(audit.findings[0].code, "live/unreachable");
  await client.close();
});
