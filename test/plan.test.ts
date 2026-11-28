import assert from "node:assert/strict";
import { test } from "node:test";
import { absolute, pageSchema } from "../engine/jsonld";
import { activeAnnouncement, breadcrumbs, nearbyLocations, servicesAt } from "../engine/links";
import { llmsTxt, redirectsFile, robotsTxt, sitemapEntries, sitemapFiles, vercelRedirects } from "../engine/output";
import { ids } from "../engine/plan";
import { checkReport } from "../engine/report";
import { LONG_NOTE, TODAY, makeConfig, makeDataset, makeLocation, makeService, makeSite } from "./helpers";

const codes = (site: { findings: { code: string }[] }) => site.findings.map((f) => f.code);

test("plan: hubs are only built when they list enough locations", () => {
  const locations = [
    makeLocation({ id: "a", city: "Vancouver" }),
    makeLocation({ id: "b", city: "Vancouver" }),
    makeLocation({ id: "c", city: "Victoria" }),
    makeLocation({ id: "d", city: "Portland", region: "OR", regionName: "Oregon" }),
  ];
  const site = makeSite(makeDataset({ locations }));
  assert.ok(site.pageById.has(ids.region("CA-BC")));
  assert.ok(site.pageById.has(ids.city("CA-BC", "Vancouver")));
  assert.ok(!site.pageById.has(ids.city("CA-BC", "Victoria")), "a city with one location gets no hub");
  assert.ok(!site.pageById.has(ids.region("CA-OR")), "a region with one location gets no hub");
  assert.ok(site.skipped.some((s) => s.family === "region" && s.key === "Oregon"));
  assert.equal(site.pageById.get(ids.location("a"))!.path, `/locations/${locations[0]!.slug}/`);
});

test("plan: a service at a location gets its own page only with a real local note", () => {
  const locations = [makeLocation({ id: "a" }), makeLocation({ id: "b" })];
  const services = [makeService("repairs"), makeService("rentals"), makeService("unused")];
  const offerings = [
    { locationId: "a", serviceId: "repairs", localNote: LONG_NOTE, row: 2 },
    { locationId: "b", serviceId: "repairs", localNote: "Short note.", row: 3 },
    { locationId: "a", serviceId: "rentals", row: 4 },
  ];
  const site = makeSite(makeDataset({ locations, services, offerings }));
  assert.ok(site.pageById.has(ids.serviceLocation("a", "repairs")));
  assert.ok(!site.pageById.has(ids.serviceLocation("b", "repairs")));
  assert.ok(!site.pageById.has(ids.serviceLocation("a", "rentals")));
  assert.ok(!site.pageById.has(ids.service("unused")), "a service nobody offers gets no page");
  const reasons = site.skipped.filter((s) => s.family === "service-location").map((s) => s.reason);
  assert.ok(reasons.some((r) => r.startsWith("No local note")));
  assert.ok(reasons.some((r) => r.includes("2 words")));
  // The location page links to the pair page where it exists and to the general page where it does not.
  const links = servicesAt(site, "a");
  assert.deepEqual(links.map((l) => l.hasOwnPage), [true, false]);
});

test("plan: thin, stale, copied and unopened pages are held out of the index, not hidden from visitors", () => {
  const copied = (name: string) => `Our ${name} shop offers friendly service, expert mechanics and a wide range of bikes and parts for every kind of rider. Come and visit ${name} today and see why local riders choose us for repairs, rentals and advice all year round, in every season.`;
  const locations = [
    makeLocation({ id: "good" }),
    makeLocation({ id: "thin", localIntro: "A nice shop." }),
    makeLocation({ id: "soon", status: "coming-soon", opensOn: "2027-02-01" }),
    makeLocation({ id: "copy1", name: "Kitsilano", localIntro: copied("Kitsilano") }),
    makeLocation({ id: "copy2", name: "Beltline", localIntro: copied("Beltline") }),
    makeLocation({ id: "stale", reviewBy: "2026-10-01" }),
  ];
  const site = makeSite(makeDataset({ locations }));
  const page = (id: string) => site.pageById.get(ids.location(id))!;
  assert.equal(page("good").index, true);
  assert.equal(page("thin").index, false);
  assert.equal(page("soon").index, false);
  assert.equal(page("copy1").index, false);
  assert.equal(page("copy2").index, false);
  assert.equal(page("stale").index, true, "stale facts only warn by default");
  assert.ok(codes(site).includes("content/thin-location"));
  assert.ok(codes(site).includes("content/near-duplicate"));
  assert.ok(codes(site).includes("content/stale-facts"));
  assert.equal(site.findings.filter((f) => f.severity === "error").length, 0);
  // Held pages are built but never submitted.
  const urls = sitemapEntries(site).map((e) => e.loc);
  assert.ok(urls.includes(absolute(site, page("good").path)));
  assert.ok(!urls.includes(absolute(site, page("thin").path)));

  const strict = makeSite(makeDataset({ locations }), makeConfig((c) => { c.quality.staleFacts = "hold"; c.quality.thinContent = "error"; }));
  assert.equal(strict.pageById.get(ids.location("stale"))!.index, false);
  assert.ok(strict.findings.some((f) => f.code === "content/thin-location" && f.severity === "error"));
});

test("plan: closed locations get no page and a redirect to their replacement", () => {
  const locations = [makeLocation({ id: "open", slug: "open-shop" }), makeLocation({ id: "gone", slug: "gone-shop", status: "closed", redirectTo: "open" })];
  const site = makeSite(makeDataset({ locations }));
  assert.ok(!site.pageById.has(ids.location("gone")));
  assert.deepEqual(site.redirects.map((r) => `${r.from} ${r.to}`), ["/locations/gone-shop/ /locations/open-shop/", "/locations/gone-shop/* /locations/open-shop/"]);
  assert.equal(redirectsFile(site.redirects).split("\n")[0], "/locations/gone-shop/ /locations/open-shop/ 301");
  assert.deepEqual(vercelRedirects(site.redirects)[1], { source: "/locations/gone-shop/:path*", destination: "/locations/open-shop/", permanent: true });
});

test("plan: duplicate titles and unknown template tokens are errors", () => {
  const locations = [makeLocation({ id: "a", name: "Downtown", city: "Springfield" }), makeLocation({ id: "b", name: "Downtown", city: "Springfield" })];
  assert.ok(codes(makeSite(makeDataset({ locations }))).includes("page/duplicate-title"));
  const config = makeConfig((c) => { c.templates.location.title = "{brand} {location} {nonsense}"; });
  assert.ok(codes(makeSite(makeDataset({ locations: [makeLocation()] }), config)).includes("page/unfilled-token"));
});

test("links: nearby locations are the closest ones within range, and every page is reachable", () => {
  const locations = [
    makeLocation({ id: "a", lat: 49.26, lng: -123.16 }),
    makeLocation({ id: "b", lat: 49.27, lng: -123.1 }),
    makeLocation({ id: "c", lat: 49.31, lng: -123.08 }),
    makeLocation({ id: "far", lat: 45.5, lng: -122.6, region: "OR", regionName: "Oregon" }),
  ];
  const site = makeSite(makeDataset({ locations, services: [makeService("repairs")], offerings: [{ locationId: "a", serviceId: "repairs", localNote: LONG_NOTE, row: 2 }] }));
  assert.deepEqual(nearbyLocations(site, "a").map((n) => n.location.id), ["b", "c"]);
  assert.deepEqual(nearbyLocations(site, "far"), []);
  assert.ok(site.linkStats.every((s) => s.depth >= 0), "no page is unreachable");
  assert.ok(Math.max(...site.linkStats.map((s) => s.depth)) <= 3);
  assert.ok(!site.findings.some((f) => f.code === "links/unreachable"));
  const pair = site.pageById.get(ids.serviceLocation("a", "repairs"))!;
  assert.deepEqual(breadcrumbs(site, pair).map((c) => c.name), ["Home", "Locations", locations[0]!.name]);
});

test("links: an announcement disappears the day after it expires", () => {
  const location = makeLocation({ announcement: "Closed for the holiday.", announcementExpires: "2026-12-26" });
  assert.equal(activeAnnouncement(location, "2026-12-26"), "Closed for the holiday.");
  assert.equal(activeAnnouncement(location, "2026-12-27"), undefined);
});

test("schema: a location page states the business once, with hours only while open", () => {
  const open = makeLocation({ id: "open" });
  const soon = makeLocation({ id: "soon", status: "coming-soon", opensOn: "2027-02-01", hours: [] });
  const faqs = [{ scope: "location:open", question: "Is there parking?", answer: "Yes, behind the shop.", row: 2 }];
  const site = makeSite(makeDataset({ locations: [open, soon], faqs }));
  const graph = (id: string) => (pageSchema(site, site.pageById.get(ids.location(id))!) as { "@graph": Record<string, unknown>[] })["@graph"];
  const business = graph("open").find((n) => n["@type"] === "BikeStore")!;
  assert.equal(business.telephone, open.phone);
  assert.equal((business.address as Record<string, string>).postalCode, open.postalCode);
  assert.ok(Array.isArray(business.openingHoursSpecification));
  assert.ok(graph("open").some((n) => n["@type"] === "FAQPage"));
  assert.ok(graph("open").some((n) => n["@type"] === "BreadcrumbList"));
  const unopened = graph("soon").find((n) => n["@type"] === "BikeStore")!;
  assert.ok(!("openingHoursSpecification" in unopened));
  assert.ok(!graph("soon").some((n) => n["@type"] === "FAQPage"), "no FAQ markup without visible FAQs");
});

test("output: sitemap splits past the limit; robots and llms.txt point at indexable pages only", () => {
  const locations = Array.from({ length: 6 }, () => makeLocation({ region: "ZZ", regionName: "Zed" }));
  locations[0] = makeLocation({ id: "held", name: "Held", localIntro: "Too short.", region: "ZZ", regionName: "Zed" });
  const site = makeSite(makeDataset({ locations }));
  const single = sitemapFiles(site);
  assert.equal(single.length, 1);
  assert.ok(single[0]!.body.includes("<lastmod>2026-11-01</lastmod>"));
  const split = sitemapFiles(site, 3);
  assert.equal(split[0]!.path, "/sitemap.xml");
  assert.ok(split[0]!.body.includes("<sitemapindex"));
  assert.ok(split.length >= 3);
  assert.ok(robotsTxt(site).includes("Sitemap: https://testco.example/sitemap.xml"));
  const llms = llmsTxt(site);
  assert.ok(llms.startsWith("# Testco"));
  assert.ok(!llms.includes("Testco Held"), "held pages are not advertised");
});

test("report: the check report names what is held and what was skipped", () => {
  const site = makeSite(makeDataset({ locations: [makeLocation(), makeLocation({ localIntro: "Tiny." })] }), makeConfig(), TODAY);
  const report = checkReport(site);
  assert.ok(report.includes("### Held pages"));
  assert.ok(report.includes("local text too short"));
  assert.ok(report.includes("The build can go ahead."));
});
