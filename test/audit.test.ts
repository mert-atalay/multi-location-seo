import assert from "node:assert/strict";
import { test } from "node:test";
import { auditBuild, type BuiltPage } from "../engine/audit";
import { absolute, displayName, pageSchema } from "../engine/jsonld";
import { faqsFor } from "../engine/links";
import { displayPhone } from "../engine/load";
import { sitemapFiles } from "../engine/output";
import { ids } from "../engine/plan";
import type { Site } from "../engine/site";
import type { PlannedPage } from "../engine/types";
import { makeDataset, makeLocation, makeSite } from "./helpers";

/** A minimal but correct rendering of a planned page. */
function render(site: Site, page: PlannedPage): string {
  const location = site.dataset.locations.find((l) => l.id === page.locationId);
  const links = site.edges.filter((e) => e.from === page.id && e.kind !== "nav").map((e) => `<a href="${site.pageById.get(e.to)!.path}">x</a>`);
  const facts = location && page.family === "location" ? `<p>${displayName(site, location)} ${location.street} ${location.city} ${location.postalCode} ${displayPhone(location.phone)}</p>` : "";
  const faqs = faqsFor(site, page).map((f) => `<p>${f.question}</p>`).join("");
  return `<html><head><title>${page.title}</title><meta name="description" content="${page.description}">
    <link rel="canonical" href="${absolute(site, page.path)}">${page.index ? "" : '<meta name="robots" content="noindex, follow">'}
    <script type="application/ld+json">${JSON.stringify(pageSchema(site, page))}</script></head>
    <body><header><a href="/">Home</a></header><main><h1>${page.h1}</h1>${facts}${faqs}${links.join("")}</main></body></html>`;
}

function fixture() {
  const locations = [makeLocation({ id: "a" }), makeLocation({ id: "b" }), makeLocation({ id: "held", localIntro: "Short." })];
  const faqs = [{ scope: "location:a", question: "Is there parking?", answer: "Yes.", row: 2 }];
  const site = makeSite(makeDataset({ locations, faqs }));
  const built: BuiltPage[] = site.pages.map((page) => ({ path: page.path, html: render(site, page) }));
  const sitemap = sitemapFiles(site).map((f) => f.body).join("\n");
  return { site, built, sitemap };
}

test("audit: a build that matches the plan is clean", () => {
  const { site, built, sitemap } = fixture();
  const result = auditBuild(site, built, sitemap);
  assert.deepEqual(result.findings, []);
  assert.equal(result.pagesChecked, site.pages.length);
  assert.ok(result.linksChecked > 0);
});

test("audit: drift between the plan and the HTML is reported", () => {
  const { site, built, sitemap } = fixture();
  const pathOf = (id: string) => site.pageById.get(ids.location(id))!.path;
  const edit = (path: string, change: (html: string) => string) => {
    const file = built.find((b) => b.path === path)!;
    file.html = change(file.html);
  };
  const a = site.dataset.locations.find((l) => l.id === "a")!;
  edit(pathOf("a"), (html) => html.replace(`${displayPhone(a.phone)}</p>`, "</p>").replace("<p>Is there parking?</p>", ""));
  edit(pathOf("b"), (html) => html.replace("<h1>", "<h1>Extra</h1><h1>").replace(/<link rel="canonical"[^>]+>/, ""));
  edit(pathOf("held"), (html) => html.replace('<meta name="robots" content="noindex, follow">', ""));
  edit("/locations/", (html) => html.replace(`<a href="${pathOf("b")}">x</a>`, '<a href="/nowhere/">x</a>'));
  built.push({ path: "/surprise/", html: "<html></html>" });
  const codes = auditBuild(site, built, sitemap.replace(absolute(site, pathOf("a")), absolute(site, pathOf("held")))).findings.map((f) => `${f.code} ${f.where}`);
  const has = (code: string, where: string) => assert.ok(codes.includes(`${code} ${where}`), `${code} ${where}\n${codes.join("\n")}`);
  has("built/schema-not-visible", pathOf("a"));
  has("built/h1-count", pathOf("b"));
  has("built/canonical", pathOf("b"));
  has("built/robots", pathOf("held"));
  has("built/broken-link", "/locations/");
  has("built/planned-link-missing", "/locations/");
  has("built/unplanned-page", "/surprise/");
  has("built/sitemap", pathOf("a"));
  has("built/sitemap", pathOf("held"));
  assert.equal(codes.filter((c) => c.startsWith("built/schema-not-visible")).length, 2, "the missing phone and the hidden FAQ");
});

test("audit: a planned page the build did not produce is an error", () => {
  const { site, built, sitemap } = fixture();
  const result = auditBuild(site, built.filter((b) => b.path !== "/locations/"), sitemap);
  assert.ok(result.findings.some((f) => f.code === "built/missing-page" && f.where === "/locations/"));
});
