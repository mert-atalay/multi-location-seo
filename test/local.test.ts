import assert from "node:assert/strict";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { buildPatch, diffListing, fromGbpSpecialHours, listingToRow, toGbpHours, toGbpSpecialHours, type GbpLocation } from "../engine/adapters/businessProfile";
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
