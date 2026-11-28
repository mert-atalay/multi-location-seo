import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { test } from "node:test";
import {
  applyPatch,
  buildPatch,
  diffListing,
  fromGbpHours,
  hoursText,
  listGbpLocations,
  listingToRow,
  matchListings,
  toGbpHours,
  type GbpLocation,
} from "../engine/adapters/businessProfile";
import { changedUrls, submitIndexNow } from "../engine/adapters/indexnow";
import { compareListing, listingHours } from "../engine/adapters/places";
import { indexChanges, inspectUrl, pickUrls, serviceAccountJwt, type Fetch } from "../engine/adapters/searchConsole";
import { parseHours } from "../engine/hours";
import { makeLocation } from "./helpers";

interface Call { url: string; method: string; headers: Record<string, string>; body: unknown }

/** A fetch stand-in that records calls and answers from a queue. No test touches the network. */
function mockFetch(responses: { status?: number; json?: unknown }[]): { fetcher: Fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetcher: Fetch = async (url, init) => {
    calls.push({ url, method: init?.method ?? "GET", headers: init?.headers ?? {}, body: init?.body ? JSON.parse(init.body) : undefined });
    const next = responses.shift() ?? { status: 500, json: { error: "no response queued" } };
    const status = next.status ?? 200;
    return { ok: status >= 200 && status < 300, status, json: async () => next.json, text: async () => JSON.stringify(next.json) };
  };
  return { fetcher, calls };
}

test("search console: the service account JWT is signed and carries the read-only scope", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const jwt = serviceAccountJwt({ client_email: "bot@example.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }).toString() }, 1_800_000_000);
  const [header, claims, signature] = jwt.split(".") as [string, string, string];
  const decoded = JSON.parse(Buffer.from(claims, "base64url").toString());
  assert.equal(decoded.scope, "https://www.googleapis.com/auth/webmasters.readonly");
  assert.equal(decoded.exp - decoded.iat, 3600);
  assert.ok(createVerify("RSA-SHA256").update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, "base64url")));
});

test("search console: an inspection is requested and read correctly", async () => {
  const { fetcher, calls } = mockFetch([{ json: { inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed", lastCrawlTime: "2026-11-20T08:00:00Z", googleCanonical: "https://x.example/a/", userCanonical: "https://x.example/a/" } } } }]);
  const status = await inspectUrl(fetcher, "token", "sc-domain:x.example", "https://x.example/a/", "2026-11-28T00:00:00Z");
  assert.equal(calls[0]!.url, "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect");
  assert.deepEqual(calls[0]!.body, { inspectionUrl: "https://x.example/a/", siteUrl: "sc-domain:x.example" });
  assert.equal(calls[0]!.headers.authorization, "Bearer token");
  assert.equal(status.verdict, "PASS");
  assert.equal(status.coverage, "Submitted and indexed");
  await assert.rejects(inspectUrl(mockFetch([{ status: 403, json: { error: "forbidden" } }]).fetcher, "t", "p", "u", "now"), /403/);
});

test("search console: unchecked URLs go first, and drops are what gets reported", () => {
  const status = (url: string, verdict: string, checkedAt: string, extra = {}) => ({ url, verdict, coverage: verdict === "PASS" ? "Submitted and indexed" : "Crawled - currently not indexed", checkedAt, ...extra });
  const history = { a: status("a", "PASS", "2026-11-01"), b: status("b", "PASS", "2026-11-20"), c: status("c", "NEUTRAL", "2026-11-10") };
  assert.deepEqual(pickUrls(["a", "b", "c", "new"], history, 2), ["new", "a"]);
  const changes = indexChanges(history, [status("a", "NEUTRAL", "2026-11-28"), status("b", "PASS", "2026-11-28", { googleCanonical: "other" }), status("c", "PASS", "2026-11-28")]);
  assert.deepEqual(changes.map((c) => `${c.url}:${c.kind}`), ["a:dropped", "b:canonical-mismatch", "c:indexed"]);
});

test("indexnow: only changed URLs are sent, with the key location", async () => {
  const entries = [{ loc: "https://x.example/a/", lastmod: "2026-11-01" }, { loc: "https://x.example/b/", lastmod: "2026-11-20" }];
  assert.deepEqual(changedUrls(entries, { "https://x.example/a/": "2026-11-01", "https://x.example/b/": "2026-10-01" }), ["https://x.example/b/"]);
  const { fetcher, calls } = mockFetch([{ status: 202, json: {} }]);
  const result = await submitIndexNow(fetcher, "https://x.example", "abcdef1234567890", ["https://x.example/b/"]);
  assert.equal(result.submitted, 1);
  assert.deepEqual(calls[0]!.body, { host: "x.example", key: "abcdef1234567890", keyLocation: "https://x.example/abcdef1234567890.txt", urlList: ["https://x.example/b/"] });
  await assert.rejects(submitIndexNow(fetcher, "https://x.example", "short", []), /INDEXNOW_KEY/);
});

test("places: a listing that disagrees with the data is reported field by field", () => {
  const location = makeLocation({ id: "a", phone: "+16045550142", hours: parseHours("Mo-Fr 09:00-18:00") });
  const periods = [1, 2, 3, 4, 5].map((day) => ({ open: { day, hour: 9, minute: 0 }, close: { day, hour: day === 5 ? 17 : 18, minute: 0 } }));
  assert.ok(listingHours({ regularOpeningHours: { periods } }).has("Fr 09:00-17:00"), "Google's day 5 is Friday");
  const same = compareListing(location, { displayName: { text: "Testco Shop" }, internationalPhoneNumber: "+1 604-555-0142", websiteUri: "https://x.example/locations/a/?utm_source=google", businessStatus: "OPERATIONAL", regularOpeningHours: { periods: periods.map((p) => ({ ...p, close: { ...p.close, hour: 18 } })) } }, "Testco", "https://x.example/locations/a/");
  assert.deepEqual(same, []);
  const codes = compareListing(location, { displayName: { text: "Some Other Shop" }, internationalPhoneNumber: "+1 604-555-9999", websiteUri: "https://x.example/", businessStatus: "CLOSED_TEMPORARILY", regularOpeningHours: { periods } }, "Testco", "https://x.example/locations/a/").map((f) => f.code);
  assert.deepEqual(codes.sort(), ["listing/hours", "listing/name", "listing/phone", "listing/status", "listing/website"]);
});

const listing = (over: Partial<GbpLocation> = {}): GbpLocation => ({
  name: "locations/111",
  title: "Testco Harbour",
  storeCode: "a",
  phoneNumbers: { primaryPhone: "(604) 555-0142" },
  storefrontAddress: { regionCode: "CA", postalCode: "V6K 2H4", administrativeArea: "BC", locality: "Vancouver", addressLines: ["2186 Larkspur Street"] },
  websiteUri: "https://x.example/locations/a/",
  regularHours: { periods: toGbpHours(parseHours("Mo-Fr 09:00-18:00")) },
  latlng: { latitude: 49.2684, longitude: -123.168 },
  metadata: { placeId: "ChIJ-test" },
  ...over,
});
const row = () => makeLocation({ id: "a", phone: "+16045550142", street: "2186 Larkspur Street", city: "Vancouver", region: "BC", postalCode: "V6K 2H4", country: "CA", hours: parseHours("Mo-Fr 09:00-18:00") });

test("business profile: hours convert both ways and print in the data format", () => {
  const hours = parseHours("Mo-Fr 09:00-18:30; Sa 10:00-17:00; Su closed");
  assert.deepEqual(fromGbpHours(toGbpHours(hours)), hours);
  assert.equal(hoursText(hours), "Mo-Fr 09:00-18:30; Sa 10:00-17:00; Su closed");
});

test("business profile: listings are paged through and matched by store code, then place id", async () => {
  const { fetcher, calls } = mockFetch([{ json: { locations: [listing()], nextPageToken: "p2" } }, { json: { locations: [listing({ name: "locations/222", storeCode: undefined, metadata: { placeId: "ChIJ-b" } }), listing({ name: "locations/333", storeCode: "zzz" })] } }]);
  const remote = await listGbpLocations(fetcher, "token", "accounts/1");
  assert.equal(remote.length, 3);
  assert.ok(calls[0]!.url.startsWith("https://mybusinessbusinessinformation.googleapis.com/v1/accounts/1/locations?readMask="));
  assert.ok(calls[1]!.url.includes("pageToken=p2"));
  const result = matchListings([row(), makeLocation({ id: "b", placeId: "ChIJ-b" }), makeLocation({ id: "c" })], remote);
  assert.deepEqual(result.matched.map((m) => `${m.location.id}=${m.listing.name}`), ["a=locations/111", "b=locations/222"]);
  assert.deepEqual(result.unmatchedRows.map((l) => l.id), ["c"]);
  assert.deepEqual(result.unmatchedListings.map((g) => g.name), ["locations/333"]);
});

test("business profile: a listing in agreement produces no diff and no patch", () => {
  const diffs = diffListing(row(), listing(), "https://x.example/locations/a/");
  assert.deepEqual(diffs, []);
  assert.equal(buildPatch(row(), diffs, ["phone", "website", "hours"], "https://x.example/locations/a/"), null);
});

test("business profile: the patch covers only the fields asked for, and never the address by default", async () => {
  const remote = listing({ phoneNumbers: { primaryPhone: "+1 604-555-9999" }, websiteUri: "https://x.example/", regularHours: { periods: toGbpHours(parseHours("Mo-Fr 09:00-17:00")) }, storefrontAddress: { regionCode: "CA", postalCode: "V6K 2H4", administrativeArea: "BC", locality: "Vancouver", addressLines: ["2100 Larkspur Street"] } });
  const page = "https://x.example/locations/a/";
  const diffs = diffListing(row(), remote, page, "utm_source=google");
  assert.deepEqual(diffs.map((d) => d.field), ["phone", "website", "hours", "address"]);
  const patch = buildPatch(row(), diffs, ["phone", "website", "hours"], page, "utm_source=google")!;
  assert.equal(patch.updateMask, "phoneNumbers,websiteUri,regularHours");
  assert.equal(patch.body.websiteUri, "https://x.example/locations/a/?utm_source=google");
  assert.equal(patch.body.phoneNumbers?.primaryPhone, "+16045550142");
  assert.ok(!("storefrontAddress" in patch.body));
  assert.equal(buildPatch(row(), diffs, ["hours"], page)!.updateMask, "regularHours");
  assert.equal(buildPatch(row(), diffs, ["address"], page)!.body.storefrontAddress?.addressLines?.[0], "2186 Larkspur Street");

  const { fetcher, calls } = mockFetch([{ json: {} }]);
  await applyPatch(fetcher, "token", remote.name, patch);
  assert.equal(calls[0]!.method, "PATCH");
  assert.equal(calls[0]!.url, "https://mybusinessbusinessinformation.googleapis.com/v1/locations/111?updateMask=phoneNumbers%2CwebsiteUri%2CregularHours");
  await assert.rejects(applyPatch(mockFetch([{ status: 400, json: {} }]).fetcher, "t", remote.name, patch), /400/);
});

test("business profile: an existing listing becomes a starter row", () => {
  const made = listingToRow(listing(), "Testco", "2026-11-28");
  assert.equal(made.id, "a");
  assert.equal(made.name, "Harbour");
  assert.equal(made.phone, "+16045550142");
  assert.equal(made.hours, "Mo-Fr 09:00-18:00; Sa-Su closed");
  assert.equal(made.place_id, "ChIJ-test");
  assert.equal(made.lat, "49.2684");
  assert.equal(made.review_by, "", "the review date is left for a person to set");
});
