#!/usr/bin/env node
// The command-line tool. Run `npm run mlseo help` for the list of commands.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import config from "../mlseo.config";
import {
  applyPatch,
  buildPatch,
  diffListing,
  gbpAccessToken,
  listGbpLocations,
  listingToRow,
  matchListings,
  type SyncField,
} from "../engine/adapters/businessProfile";
import { changedUrls, submitIndexNow } from "../engine/adapters/indexnow";
import { compareListing, fetchPlace } from "../engine/adapters/places";
import { accessToken, indexChanges, inspectUrl, pickUrls, type Fetch, type IndexHistory, type IndexStatus } from "../engine/adapters/searchConsole";
import { auditBuild, readBuild } from "../engine/audit";
import { FAQ_COLUMNS, LOCATION_COLUMNS, OFFERING_COLUMNS, SERVICE_COLUMNS } from "../engine/columns";
import { toCsv } from "../engine/csv";
import { absolute } from "../engine/jsonld";
import { resolveDataDir } from "../engine/load";
import { sitemapEntries } from "../engine/output";
import { liveLocations, paths } from "../engine/plan";
import { auditReport, checkReport, consoleSummary, countsText, findingsMarkdown, linksMarkdown, planMarkdown } from "../engine/report";
import { errorCount, loadSite } from "../engine/site";
import type { Finding } from "../engine/types";

const root = process.cwd();
const reportsDir = join(root, "reports");
const stateDir = join(root, ".mlseo");
const fetcher = fetch as unknown as Fetch;

if (existsSync(join(root, ".env"))) process.loadEnvFile(join(root, ".env"));

const args = process.argv.slice(2);
const command = args[0] ?? "help";
const flag = (name: string) => args.includes(`--${name}`);
const option = (name: string): string | undefined => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

function write(dir: string, name: string, content: string): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, content);
  return file;
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as T;
  } catch {
    return fallback;
  }
}

function need(name: string): string {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set. Add it to .env (see .env.example).`);
    process.exit(2);
  }
  return value;
}

const summaryLine = countsText;

/** Run the pre-build checks, write the report, and return whether the build may go ahead. */
function check(): boolean {
  const site = loadSite({ fresh: true });
  write(reportsDir, "check.md", checkReport(site));
  write(reportsDir, "check.json", JSON.stringify({ today: site.today, findings: site.findings, pages: site.pages, skipped: site.skipped, redirects: site.redirects, linkStats: site.linkStats }, null, 2));
  const text = consoleSummary(site.findings);
  if (text) console.log(text + "\n");
  const held = site.pages.filter((p) => !p.index).length;
  console.log(`Data: ${site.dataset.dir.replace(root + "/", "")}  (checked as of ${site.today})`);
  console.log(`Plan: ${site.pages.length} pages, ${site.pages.length - held} for the index, ${held} held, ${site.skipped.length} not built`);
  console.log(`Check: ${summaryLine(site.findings)}  ->  reports/check.md`);
  const blocked = errorCount(site.findings) > 0 || (flag("strict") && site.findings.some((f) => f.severity === "warning"));
  if (blocked) console.log("\nThe build is blocked until the errors above are fixed.");
  return !blocked;
}

function audit(): boolean {
  const site = loadSite();
  const dist = join(root, "dist");
  const built = readBuild(dist);
  if (built.length === 0) {
    console.error("No build found in dist/. Run `npm run build` first.");
    return false;
  }
  const sitemapXml = ["sitemap.xml", ...Array.from({ length: 50 }, (_, i) => `sitemap-${i + 1}.xml`)]
    .map((name) => join(dist, name))
    .filter((file) => existsSync(file))
    .map((file) => readFileSync(file, "utf8"))
    .join("\n");
  const result = auditBuild(site, built, sitemapXml);
  write(reportsDir, "audit.md", auditReport(site, result.findings, result.pagesChecked, result.linksChecked));
  const text = consoleSummary(result.findings);
  if (text) console.log(text + "\n");
  console.log(`Audit: ${result.pagesChecked} pages and ${result.linksChecked} links checked, ${summaryLine(result.findings)}  ->  reports/audit.md`);
  return errorCount(result.findings) === 0;
}

function init(): void {
  const dir = join(root, "data");
  if (existsSync(join(dir, "brand.json")) && !flag("force")) {
    console.error("data/ already exists. Use --force to overwrite its files.");
    process.exit(2);
  }
  const brand = {
    name: "Your Brand",
    legalName: "",
    schemaType: "LocalBusiness",
    category: "shop",
    tagline: "One line that says what you do",
    description: "Two or three sentences about the business. This is used on the home page and as its meta description.",
    email: "",
    priceRange: "",
    currency: "USD",
    bookingUrl: "",
    bookingLabel: "Book now",
    sameAs: [],
  };
  write(dir, "brand.json", JSON.stringify(brand, null, 2) + "\n");
  write(dir, "locations.csv", toCsv(LOCATION_COLUMNS, []));
  write(dir, "services.csv", toCsv(SERVICE_COLUMNS, []));
  write(dir, "offerings.csv", toCsv(OFFERING_COLUMNS, []));
  write(dir, "faqs.csv", toCsv(FAQ_COLUMNS, []));
  console.log("Created data/ with empty files. Every column is explained in docs/data.md.");
  console.log("Next: fill in data/brand.json and data/locations.csv, then run `npm run check`.");
  console.log("If your locations are already on Google Business Profile, `npm run mlseo gbp import` can fill most of locations.csv for you.");
}

async function pull(): Promise<void> {
  const entries = Object.entries(config.sources);
  if (entries.length === 0) {
    console.log("No remote sources are configured. Add them under `sources` in mlseo.config.ts.");
    return;
  }
  const dir = join(root, "data");
  for (const [name, url] of entries) {
    if (!/^[a-z-]+\.(csv|json)$/.test(name)) throw new Error(`Source name "${name}" must be a file name such as locations.csv.`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not download ${name} (${response.status}).`);
    write(dir, name, await response.text());
    console.log(`Updated data/${name}`);
  }
  console.log("Review the changes with `git diff data/`, then run `npm run check`.");
}

async function indexStatus(): Promise<void> {
  const site = loadSite();
  const property = need("GSC_PROPERTY");
  const limit = Number(option("limit") ?? 200);
  const historyFile = join(stateDir, "index-status.json");
  const history = readJson<IndexHistory>(historyFile, {});
  const urls = pickUrls(sitemapEntries(site).map((e) => e.loc), history, limit);
  const token = await accessToken(fetcher);
  const now = new Date().toISOString();
  const results: IndexStatus[] = [];
  for (const url of urls) {
    results.push(await inspectUrl(fetcher, token, property, url, now));
    process.stdout.write(`\rInspected ${results.length} of ${urls.length}`);
  }
  process.stdout.write("\n");
  const changes = indexChanges(history, results);
  for (const result of results) history[result.url] = result;
  write(stateDir, "index-status.json", JSON.stringify(history, null, 2));

  const all = Object.values(history);
  const indexed = all.filter((s) => s.verdict === "PASS").length;
  const lines = [
    "# Index status",
    "",
    `${indexed} of ${all.length} checked URLs are on Google. ${results.length} were inspected in this run.`,
    "",
    "## Needs attention",
    "",
    changes.length === 0 ? "Nothing changed for the worse." : "| URL | What | Detail |\n| --- | --- | --- |\n" + changes.map((c) => `| ${c.url} | ${c.kind} | ${c.detail} |`).join("\n"),
    "",
    "## All checked URLs",
    "",
    "| URL | Google says | Last crawl | Checked |",
    "| --- | --- | --- | --- |",
    ...all.sort((a, b) => a.url.localeCompare(b.url)).map((s) => `| ${s.url} | ${s.coverage} | ${s.lastCrawl?.slice(0, 10) ?? ""} | ${s.checkedAt.slice(0, 10)} |`),
    "",
  ];
  write(reportsDir, "index-status.md", lines.join("\n"));
  console.log(`${indexed} of ${all.length} checked URLs are indexed; ${changes.filter((c) => c.kind !== "indexed").length} need attention  ->  reports/index-status.md`);
}

async function indexNow(): Promise<void> {
  const site = loadSite();
  const key = need("INDEXNOW_KEY");
  const stateFile = join(stateDir, "indexnow.json");
  const last = flag("all") ? {} : readJson<Record<string, string>>(stateFile, {});
  const entries = sitemapEntries(site);
  const urls = changedUrls(entries, last);
  if (urls.length === 0) {
    console.log("No URLs changed since the last submission.");
    return;
  }
  if (flag("dry-run")) {
    console.log(`Would submit ${urls.length} URLs:\n${urls.join("\n")}`);
    return;
  }
  const result = await submitIndexNow(fetcher, site.config.site.baseUrl, key, urls);
  write(stateDir, "indexnow.json", JSON.stringify(Object.fromEntries(entries.map((e) => [e.loc, e.lastmod])), null, 2));
  console.log(`Submitted ${result.submitted} URLs to IndexNow.`);
}

async function listings(): Promise<void> {
  const site = loadSite();
  const apiKey = need("GOOGLE_MAPS_API_KEY");
  const findings: Finding[] = [];
  let checked = 0;
  for (const location of liveLocations(site.dataset)) {
    if (location.status === "coming-soon") continue;
    if (!location.placeId) {
      findings.push({ code: "listing/no-place-id", severity: "info", where: `${location.id} (${location.name})`, message: "No place_id, so the listing was not checked." });
      continue;
    }
    const place = await fetchPlace(fetcher, apiKey, location.placeId);
    findings.push(...compareListing(location, place, site.dataset.brand.name, absolute(site, paths.location(location))));
    checked++;
  }
  write(reportsDir, "listings.md", `# Listing check\n\n${checked} listings compared with the data.\n\n${findingsMarkdown(findings)}`);
  const text = consoleSummary(findings);
  if (text) console.log(text + "\n");
  console.log(`${checked} listings checked, ${findings.filter((f) => f.severity === "warning").length} differences  ->  reports/listings.md`);
}

async function gbp(): Promise<void> {
  const sub = args[1] ?? "diff";
  const account = need("GBP_ACCOUNT");
  const token = await gbpAccessToken(fetcher);
  const remote = await listGbpLocations(fetcher, token, account);

  if (sub === "import") {
    const site = loadSite();
    const rows = remote.map((listing) => listingToRow(listing, site.dataset.brand.name, new Date().toISOString().slice(0, 10)));
    const file = write(join(root, "data"), "locations.from-gbp.csv", toCsv(LOCATION_COLUMNS, rows));
    console.log(`Wrote ${rows.length} listings to ${file.replace(root + "/", "")}.`);
    console.log("Review it, fill in local_intro and review_by for each row, then rename it to locations.csv.");
    return;
  }

  const site = loadSite();
  const { matched, unmatchedRows, unmatchedListings } = matchListings(liveLocations(site.dataset).filter((l) => l.status !== "coming-soon"), remote);
  const only = (option("only") ?? "phone,website,hours").split(",").map((f) => f.trim()) as SyncField[];
  const apply = sub === "apply" && flag("yes");
  const lines = ["# Google Business Profile sync", "", `${matched.length} rows matched to listings. Fields in scope: ${only.join(", ")}.`, ""];
  let differing = 0;
  let updated = 0;
  for (const { location, listing } of matched) {
    const pageUrl = absolute(site, paths.location(location));
    const diffs = diffListing(location, listing, pageUrl, site.config.listings.websiteParams);
    if (diffs.length === 0) continue;
    differing++;
    lines.push(`## ${location.name} (${location.id})`, "", "| Field | Data | Listing now | Action |", "| --- | --- | --- | --- |");
    for (const diff of diffs) {
      const inScope = only.includes(diff.field);
      lines.push(`| ${diff.field} | ${diff.ours} | ${diff.theirs} | ${!inScope ? "not in scope" : apply ? "updated" : "would update"} |`);
      console.log(`${location.id.padEnd(14)} ${diff.field.padEnd(8)} data: ${diff.ours}\n${" ".repeat(24)}listing: ${diff.theirs}`);
    }
    lines.push("");
    const patch = buildPatch(location, diffs, only, pageUrl, site.config.listings.websiteParams);
    if (apply && patch) {
      await applyPatch(fetcher, token, listing.name, patch);
      updated++;
    }
  }
  if (unmatchedRows.length > 0) lines.push("## Rows with no listing", "", ...unmatchedRows.map((l) => `- ${l.id} (${l.name}): set the listing's store code to "${l.id}", or put its place id in place_id.`), "");
  if (unmatchedListings.length > 0) lines.push("## Listings with no row", "", ...unmatchedListings.map((g) => `- ${g.title ?? g.name} (${g.storeCode ?? "no store code"})`), "");
  write(reportsDir, "gbp-sync.md", lines.join("\n"));
  console.log(`\n${matched.length} matched, ${differing} with differences, ${unmatchedRows.length} rows and ${unmatchedListings.length} listings unmatched  ->  reports/gbp-sync.md`);
  if (apply) console.log(`Updated ${updated} listings. Google reviews edits before they show, which can take a few days.`);
  else if (sub === "apply") console.log("Nothing was changed. Add --yes to push these values to Google Business Profile.");
  else if (differing > 0) console.log("Nothing was changed. To push the data's values: npm run mlseo gbp apply -- --yes");
}

const HELP = `mlseo: programmatic SEO for businesses with real locations

Everyday
  check              Validate the data, plan the pages, check content and links. Writes reports/check.md
  plan               Print the page plan: what is built, held and skipped, and why
  links              Print the internal link summary
  build              check, then build the site, then audit the built HTML
  audit              Audit an existing build in dist/

Setup
  init               Create data/ with empty files for your own business
  pull               Download the remote sources listed in mlseo.config.ts into data/

Connected services (each needs keys in .env)
  index-status       Ask Google Search Console which pages are indexed    [--limit 200]
  indexnow           Tell Bing and other IndexNow engines what changed    [--all] [--dry-run]
  listings           Compare each location with its public Google listing (read only)
  gbp diff           Show where Business Profile listings differ from the data
  gbp apply --yes    Push phone, website link and hours to the listings   [--only phone,website,hours,address]
  gbp import         Write your existing listings to data/locations.from-gbp.csv

Options
  --strict           With check and build: treat warnings as errors
`;

async function main(): Promise<void> {
  switch (command) {
    case "check":
      process.exit(check() ? 0 : 1);
    case "plan":
      console.log(planMarkdown(loadSite()));
      return;
    case "links":
      console.log(linksMarkdown(loadSite()));
      return;
    case "build": {
      if (!check()) process.exit(1);
      console.log("\nBuilding...");
      const result = spawnSync("npx", ["astro", "build", "--silent"], { cwd: root, stdio: "inherit", shell: process.platform === "win32" });
      if (result.status !== 0) process.exit(result.status ?? 1);
      process.exit(audit() ? 0 : 1);
    }
    case "audit":
      process.exit(audit() ? 0 : 1);
    case "init":
      init();
      return;
    case "pull":
      return pull();
    case "index-status":
      return indexStatus();
    case "indexnow":
      return indexNow();
    case "listings":
      return listings();
    case "gbp":
      return gbp();
    case "where":
      console.log(resolveDataDir(config, root));
      return;
    default:
      console.log(HELP);
  }
}

main().catch((error: Error) => {
  console.error(`\n${error.message}`);
  process.exit(1);
});
