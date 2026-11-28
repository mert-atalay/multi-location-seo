// Regression tests for defects found in an independent review before the first public release.

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildPatch, diffListing, fromGbpHours, listingToRow, toGbpHours, type GbpLocation } from "../engine/adapters/businessProfile";
import { listingHours } from "../engine/adapters/places";
import { LOCATION_COLUMNS } from "../engine/columns";
import { parseCsv, toCsv } from "../engine/csv";
import { formatTime, parseHours, parseSpecialHours, weekTable } from "../engine/hours";
import { isLink, loadDataset, normalizePhone, phoneForms, samePhone } from "../engine/load";
import { ids } from "../engine/plan";
import { configFindings, dateInZone, resolveToday } from "../engine/site";
import { hasPlaceholder, slugify, wordCount } from "../engine/text";
import { makeConfig, makeDataset, makeLocation, makeSite } from "./helpers";

test("config: an empty or malformed site address is an error, not a silent blank", () => {
  const codes = (baseUrl: string) => configFindings(makeConfig((c) => { c.site.baseUrl = baseUrl; })).map((f) => f.code);
  assert.deepEqual(codes(""), ["config/bad-base-url"]);
  assert.deepEqual(codes("www.example.com"), ["config/bad-base-url"]);
  assert.deepEqual(codes("https://www.example.com/shop"), ["config/bad-base-url"]);
  assert.deepEqual(codes("https://www.example.com"), []);
  assert.deepEqual(configFindings(makeConfig((c) => { c.site.timeZone = "Mars/Olympus"; })).map((f) => f.code), ["config/bad-time-zone"]);
  const site = makeSite(makeDataset({ locations: [makeLocation()] }), makeConfig((c) => { c.site.baseUrl = ""; }));
  assert.ok(site.findings.some((f) => f.code === "config/bad-base-url" && f.severity === "error"));
});

test("dates: today is the date where the locations are, not the date in UTC", () => {
  // 00:30 UTC on 1 January is still 31 December in Vancouver.
  const now = new Date("2027-01-01T00:30:00Z");
  assert.equal(dateInZone(now, "America/Vancouver"), "2026-12-31");
  assert.equal(dateInZone(now, "Pacific/Auckland"), "2027-01-01");
  const dataset = makeDataset();
  assert.equal(resolveToday(dataset, {}, "America/Vancouver", now), "2026-12-31");
  assert.equal(resolveToday(dataset, { MLSEO_TODAY: "2026-06-01" }, "America/Vancouver", now), "2026-06-01");
});

test("slugs: letters are transliterated, and a name with no Latin letters needs a slug", () => {
  assert.equal(slugify("Łódź"), "lodz");
  assert.equal(slugify("Straße"), "strasse");
  assert.equal(slugify("Ærø Købmand"), "aero-kobmand");
  assert.equal(slugify("渋谷"), "");
  const dir = mkdtempSync(join(tmpdir(), "mlseo-"));
  writeFileSync(join(dir, "brand.json"), JSON.stringify({ name: "Testco", schemaType: "Store", category: "shop", tagline: "t", description: "d" }));
  const row = { id: "tk", name: "渋谷", status: "open", street: "1-2-3 Dogenzaka", city: "東京", region: "13", postal_code: "150-0043", country: "JP", lat: "35.66", lng: "139.70", phone: "+81312345678", hours: "Mo-Su 10:00-20:00", local_intro: "x", verified_on: "2026-11-01", review_by: "2027-05-01" };
  writeFileSync(join(dir, "locations.csv"), toCsv(LOCATION_COLUMNS, [row]));
  assert.deepEqual(loadDataset(dir).findings.map((f) => f.code), ["data/bad-slug"]);
  writeFileSync(join(dir, "locations.csv"), toCsv(LOCATION_COLUMNS, [{ ...row, slug: "tokyo-shibuya" }]));
  assert.deepEqual(loadDataset(dir).findings, []);
});

test("hours: impossible times, contradictions and overlaps are rejected", () => {
  assert.throws(() => parseHours("Mo 09:00-24:30"), /cannot read times/);
  assert.throws(() => parseHours("Mo 24:00-02:00"), /cannot read times/);
  assert.throws(() => parseHours("Mo-Su 09:00-17:00; Su closed"), /both as closed and with opening times/);
  assert.throws(() => parseHours("Mo 09:00-18:00; Mo 10:00-12:00"), /overlapping/);
  assert.throws(() => parseSpecialHours("2026-02-30 closed"), /cannot read/);
  assert.deepEqual(parseHours("Mo 09:00-12:00; Mo 13:00-17:00").length, 2);
});

test("hours: midnight and overnight ranges are understood and sent to Business Profile correctly", () => {
  const untilMidnight = parseHours("Fr 18:00-00:00");
  assert.equal(untilMidnight[0]!.closes, "24:00");
  assert.equal(weekTable(untilMidnight, "12h")[4]!.text, "6 pm to 12 am");
  assert.deepEqual(toGbpHours(untilMidnight)[0], { openDay: "FRIDAY", openTime: { hours: 18 }, closeDay: "FRIDAY", closeTime: { hours: 24 } });

  const overnight = parseHours("Fr 22:00-02:00; Su 22:00-02:00");
  const periods = toGbpHours(overnight);
  assert.deepEqual([periods[0]!.openDay, periods[0]!.closeDay], ["FRIDAY", "SATURDAY"]);
  assert.deepEqual([periods[1]!.openDay, periods[1]!.closeDay], ["SUNDAY", "MONDAY"], "the week wraps");
  assert.deepEqual(fromGbpHours(periods), overnight, "and it reads back the same, so the diff settles");
  assert.equal(formatTime("02:00", "12h"), "2 am");
});

test("content checks do not assume English", () => {
  assert.ok(!hasPlaceholder("Abierto todo el año."), "the Spanish word todo is not a note to self");
  assert.ok(!hasPlaceholder("Jerseys in sizes [S, M, L]."));
  assert.ok(hasPlaceholder("Hours: [confirm with manager]"));
  assert.ok(hasPlaceholder("TODO write this"));
  assert.ok(hasPlaceholder("Opens at {time}"));
  assert.ok(wordCount("渋谷駅から徒歩五分の場所にある自転車店で、修理と整備を毎日行っています。") > 10, "text without spaces is still counted in words");
  assert.equal(wordCount("It's a two-part test."), 5);
});

test("phone numbers: nothing is guessed, and national forms are recognised on a page", () => {
  assert.equal(normalizePhone("+44 (0)20 7946 0958", "GB"), null);
  assert.equal(normalizePhone("+1 604 555 0142 ext. 5", "CA"), null);
  assert.equal(normalizePhone("+1 604 555 01425", "CA"), null);
  assert.equal(normalizePhone("+65 6123 4567", "SG"), "+6561234567");
  assert.ok(phoneForms("+6561234567").includes("61234567"));
  assert.deepEqual(phoneForms("+16045550142"), ["16045550142", "6045550142"]);
  assert.ok(samePhone("+65 6123 4567", "6123 4567"));
  assert.ok(samePhone("(604) 555-0142", "+16045550142"));
  assert.ok(samePhone("020 7946 0958", "+442079460958"));
  assert.ok(!samePhone("+16045550142", "+16045559999"));
  assert.ok(!samePhone("", "+16045550142"));
});

test("csv: rows of nothing but commas are skipped", () => {
  const table = parseCsv("id,name,city\n1,One,Here\n,,\n , ,\n2,Two,There\n,,\n");
  assert.deepEqual(table.rows.map((r) => r.values.id), ["1", "2"]);
  assert.equal(table.rows[1]!.line, 5);
});

test("links: only site paths and https URLs are accepted, in rows and in brand.json", () => {
  assert.ok(isLink("/book/"));
  assert.ok(isLink("https://book.example.com/x"));
  assert.ok(!isLink("//evil.example/x"));
  assert.ok(!isLink("javascript:alert(1)"));
  assert.ok(!isLink("http://insecure.example"));
  const dir = mkdtempSync(join(tmpdir(), "mlseo-"));
  writeFileSync(join(dir, "brand.json"), JSON.stringify({ name: "Testco", schemaType: "Store", category: "shop", tagline: "t", description: "d", bookingUrl: "javascript:alert(1)", logo: "//evil.example/l.png", sameAs: ["https://ok.example/", "ftp://no.example/"] }));
  writeFileSync(join(dir, "locations.csv"), toCsv(LOCATION_COLUMNS, []));
  const { dataset, findings } = loadDataset(dir);
  assert.equal(findings.filter((f) => f.code === "data/bad-link").length, 3);
  assert.equal(dataset.brand.bookingUrl, undefined, "a refused link never reaches a page");
  assert.equal(dataset.brand.logo, undefined);
  assert.deepEqual(dataset.brand.sameAs, ["https://ok.example/"]);
});

const listing = (over: Partial<GbpLocation> = {}): GbpLocation => ({
  name: "locations/1",
  title: "Testco Harbour",
  storeCode: "a",
  phoneNumbers: { primaryPhone: "+16045550142" },
  storefrontAddress: { regionCode: "CA", postalCode: "V6K 2H4", administrativeArea: "BC", locality: "Vancouver", addressLines: ["2186 Larkspur Street", "Unit 4"] },
  websiteUri: "https://x.example/locations/a/",
  regularHours: { periods: toGbpHours(parseHours("Mo-Fr 09:00-18:00")) },
  ...over,
});

test("business profile: tracking parameters are pushed when the listing lacks them", () => {
  const row = makeLocation({ id: "a", phone: "+16045550142", street: "2186 Larkspur Street", unit: "Unit 4", city: "Vancouver", region: "BC", postalCode: "V6K 2H4", country: "CA", hours: parseHours("Mo-Fr 09:00-18:00") });
  const page = "https://x.example/locations/a/";
  assert.deepEqual(diffListing(row, listing(), page), [], "no parameters configured: the plain link is fine");
  assert.deepEqual(diffListing(row, listing({ websiteUri: `${page}?utm_source=other` }), page), [], "and someone else's parameters are left alone");
  const diffs = diffListing(row, listing(), page, "utm_source=google");
  assert.deepEqual(diffs.map((d) => d.field), ["website"]);
  assert.equal(buildPatch(row, diffs, ["website"], page, "utm_source=google")!.body.websiteUri, `${page}?utm_source=google`);
  assert.deepEqual(diffListing(row, listing({ websiteUri: `${page}?utm_source=google` }), page, "utm_source=google"), []);
});

test("business profile: an imported address with a unit does not show as a difference", () => {
  const made = listingToRow(listing(), "Testco", "2026-11-28");
  assert.equal(made.street, "2186 Larkspur Street");
  assert.equal(made.unit, "Unit 4");
  const row = makeLocation({ id: "a", phone: "+16045550142", street: made.street!, unit: made.unit!, city: "Vancouver", region: "BC", postalCode: "V6K 2H4", country: "CA", hours: parseHours("Mo-Fr 09:00-18:00") });
  const page = "https://x.example/locations/a/";
  assert.deepEqual(diffListing(row, listing(), page), []);
  const moved = diffListing(row, listing({ storefrontAddress: { ...listing().storefrontAddress, addressLines: ["99 Other Road"] } }), page);
  assert.deepEqual(moved.map((d) => d.field), ["address"]);
  assert.deepEqual(buildPatch(row, moved, ["address"], page)!.body.storefrontAddress!.addressLines, ["2186 Larkspur Street", "Unit 4"]);
});

test("places: a listing that never closes reads as open all day, every day", () => {
  const hours = listingHours({ regularOpeningHours: { periods: [{ open: { day: 0, hour: 0, minute: 0 } }] } });
  assert.equal(hours.size, 7);
  assert.ok(hours.has("We 00:00-24:00"));
  assert.deepEqual([...hours].sort(), parseHours("Mo-Su 00:00-24:00").map((h) => `${h.day} ${h.opens}-${h.closes}`).sort());
});

test("plan: an opening date in the past is pointed out", () => {
  const site = makeSite(makeDataset({ locations: [makeLocation({ id: "late", status: "coming-soon", opensOn: "2026-10-01" }), makeLocation()] }));
  assert.ok(site.findings.some((f) => f.code === "content/opening-date-passed" && f.where.includes("late")));
});

test("plan: the same region code in two countries makes two separate hubs", () => {
  const us = (id: string) => makeLocation({ id, city: "Seattle", region: "WA", regionName: "Washington", country: "US" });
  const au = (id: string) => makeLocation({ id, city: "Perth", region: "WA", regionName: "Western Australia", country: "AU" });
  const site = makeSite(makeDataset({ locations: [us("s1"), us("s2"), au("p1"), au("p2")] }));
  assert.equal(site.pageById.get(ids.region("US-WA"))!.path, "/areas/washington/");
  assert.equal(site.pageById.get(ids.region("AU-WA"))!.path, "/areas/western-australia/");
  assert.ok(site.pageById.has(ids.city("US-WA", "Seattle")));
  assert.ok(site.pageById.has(ids.city("AU-WA", "Perth")));
  assert.ok(!site.findings.some((f) => f.severity === "error"));
});
