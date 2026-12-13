#!/usr/bin/env node
// The command-line tool. Run `npm run mlseo help` for the list of commands.

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import config from "../mlseo.config";
import {
  applyPatch,
  approvalProblems,
  buildPatch,
  diffListing,
  gbpAccessToken,
  listGbpLocations,
  listingToRow,
  matchListings,
  parseRemovalApprovals,
  specialHoursHold,
  type SpecialDayChange,
  type SpecialHoursComparison,
  type SpecialHoursHold,
  type SyncField,
} from "../engine/adapters/businessProfile";
import { geminiEngine, openAiEngine, perplexityEngine } from "../engine/adapters/answerEngines";
import { dataForSeoProvider, placesProvider } from "../engine/adapters/gridProviders";
import { changedUrls, submitIndexNow } from "../engine/adapters/indexnow";
import { compareListing, fetchPlace, networkFindings, type ListingHealth } from "../engine/adapters/places";
import { findEntities } from "../engine/adapters/wikidata";
import { AI_CRAWLERS, access, parseRobots } from "../engine/aiCrawlers";
import { auditMarkdown } from "../engine/answer";
import { answersMarkdown, askAbout, historyUpdate, promptsFor, share, syntheticEngine, type AnswerEngine, type AnswerHistory, type AnswerResult, type AnswerRun } from "../engine/answers";
import { accessToken, indexChanges, inspectUrl, pickUrls, type Fetch, type IndexHistory, type IndexStatus } from "../engine/adapters/searchConsole";
import { auditBuild, readBuild } from "../engine/audit";
import { FAQ_COLUMNS, LOCATION_COLUMNS, OFFERING_COLUMNS, SERVICE_COLUMNS } from "../engine/columns";
import { toCsv } from "../engine/csv";
import { gridHtml, gridMarkdown, historyKey, runGrid, sisterMap, summarize, syntheticProvider, type GridHistory, type GridProvider, type GridRun } from "../engine/grid";
import { absolute } from "../engine/jsonld";
import { auditLivePage, auditLiveSite, fetchPage, fetchText, liveUrl } from "../engine/live";
import { resolveDataDir } from "../engine/load";
import { sitemapEntries } from "../engine/output";
import { liveLocations, paths } from "../engine/plan";
import { auditReport, checkReport, consoleSummary, countsText, findingsMarkdown, linksMarkdown, planMarkdown } from "../engine/report";
import { errorCount, loadSite } from "../engine/site";
import type { Finding, Location } from "../engine/types";

const root = process.cwd();
const reportsDir = join(root, "reports");
const stateDir = join(root, ".mlseo");
const fetcher = fetch as unknown as Fetch;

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
  result.findings.push(...auditMarkdown(site, (path) => (existsSync(join(dist, path)) ? readFileSync(join(dist, path), "utf8") : null)));
  const robotsFile = join(dist, "robots.txt");
  if (existsSync(robotsFile)) {
    // The kit writes robots.txt itself, so a search crawler shut out here is a bug or a hand edit.
    const robots = parseRobots(readFileSync(robotsFile, "utf8"));
    const indexable = site.pages.filter((p) => p.index).map((p) => p.path);
    for (const crawler of AI_CRAWLERS.filter((c) => c.use !== "training")) {
      const blocked = indexable.find((path) => !access(robots, crawler.token, path).allowed);
      if (blocked) result.findings.push({ code: "built/robots-blocks-search", severity: "error", where: "/robots.txt", message: `robots.txt blocks ${crawler.token} from ${blocked}. ${crawler.product} depends on it.` });
    }
  }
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
  const health: ListingHealth[] = [];
  for (const location of liveLocations(site.dataset)) {
    if (location.status === "coming-soon") continue;
    if (!location.placeId) {
      findings.push({ code: "listing/no-place-id", severity: "info", where: `${location.id} (${location.name})`, message: "No place_id, so the listing was not checked." });
      continue;
    }
    const place = await fetchPlace(fetcher, apiKey, location.placeId);
    const differences = compareListing(location, place, site.dataset.brand.name, absolute(site, paths.location(location)));
    findings.push(...differences);
    health.push({
      locationId: location.id,
      name: location.name,
      status: place.businessStatus ?? "unknown",
      category: place.primaryTypeDisplayName?.text ?? "",
      differences: differences.length,
      ...(place.rating !== undefined ? { rating: place.rating } : {}),
      ...(place.userRatingCount !== undefined ? { reviews: place.userRatingCount } : {}),
    });
  }
  findings.push(...networkFindings(health, site.config.listings.minRating));
  const table = [
    "| Location | Status | Primary category | Rating | Reviews | Differences from the data |",
    "| --- | --- | --- | ---: | ---: | ---: |",
    ...health.map((h) => `| ${h.name} | ${h.status} | ${h.category} | ${h.rating?.toFixed(1) ?? ""} | ${h.reviews ?? ""} | ${h.differences} |`),
  ].join("\n");
  write(reportsDir, "listings.md", `# Listing check\n\n${health.length} listings compared with the data.\n\n${table}\n\n## Findings\n\n${findingsMarkdown(findings)}`);
  const text = consoleSummary(findings);
  if (text) console.log(text + "\n");
  console.log(`${health.length} listings checked, ${findings.filter((f) => f.severity === "warning").length} warnings  ->  reports/listings.md`);
}

async function live(): Promise<void> {
  const site = loadSite();
  const only = option("location");
  const findings: Finding[] = [];
  let checked = 0;
  const urls: string[] = [];
  for (const location of liveLocations(site.dataset)) {
    if (location.status === "coming-soon" || (only && location.id !== only)) continue;
    const url = liveUrl(site, location);
    urls.push(url);
    try {
      const page = await fetchPage(fetcher, url);
      findings.push(...auditLivePage(site, location, url, page.status, page.html, page.xRobotsTag));
    } catch (error) {
      findings.push({ code: "live/unreachable", severity: "error", where: `${location.id} ${url}`, message: `The page could not be fetched: ${(error as Error).message}` });
    }
    checked++;
    process.stdout.write(`\rChecked ${checked} pages`);
  }
  process.stdout.write("\n");
  const clean = checked - new Set(findings.filter((f) => f.severity !== "info").map((f) => f.where)).size;
  const byOrigin = new Map<string, string[]>();
  for (const url of urls) {
    const origin = new URL(url).origin;
    byOrigin.set(origin, [...(byOrigin.get(origin) ?? []), url]);
  }
  for (const [origin, pages] of byOrigin) {
    findings.push(...auditLiveSite(origin, pages, await fetchText(fetcher, `${origin}/robots.txt`), await fetchText(fetcher, `${origin}/llms.txt`)));
  }
  write(reportsDir, "live.md", `# Live site audit\n\n${checked} location pages fetched and compared with the data. ${clean} agree with it.\n\n${findingsMarkdown(findings)}`);
  const text = consoleSummary(findings);
  if (text) console.log(text + "\n");
  console.log(`${checked} live pages checked, ${clean} agree with the data, ${countsText(findings)}  ->  reports/live.md`);
  if (errorCount(findings) > 0) process.exitCode = 1;
}

async function grid(): Promise<void> {
  const site = loadSite();
  const demo = flag("demo");
  const cfg = site.config.grid;
  const size = Number(option("size") ?? cfg.size);
  const spacingKm = Number(option("spacing") ?? cfg.spacingKm);
  const only = option("location");
  // Every open location is needed to recognise sister locations, even when only one is measured.
  const open = liveLocations(site.dataset).filter((l) => l.status === "open");
  const placeIdOf = (l: (typeof open)[number]) => (demo ? `demo:${l.id}` : l.placeId);
  const measured = open.filter((l) => !only || l.id === only);
  const targets = measured.filter((l) => placeIdOf(l));
  const skipped = measured.filter((l) => !placeIdOf(l));
  const fallback = [site.dataset.brand.category, site.dataset.services[0]?.name.toLowerCase()].filter((k): k is string => Boolean(k));
  const keywords = option("keyword") ? [option("keyword")!] : cfg.keywords.length > 0 ? cfg.keywords : demo ? fallback : [];
  if (keywords.length === 0) {
    console.error('No search phrases. Add them under grid.keywords in mlseo.config.ts, or pass --keyword "bike shop".');
    process.exit(2);
  }
  if (targets.length === 0) {
    console.error("No open location has a place_id, so there is nothing to look for in the results. Fill in the place_id column.");
    process.exit(2);
  }
  const requests = targets.length * keywords.length * size * size;

  let provider: GridProvider;
  if (demo) provider = syntheticProvider(open, site.dataset.brand.name);
  else if (cfg.provider === "dataforseo") provider = dataForSeoProvider(fetcher, need("DATAFORSEO_LOGIN"), need("DATAFORSEO_PASSWORD"), cfg.language);
  else provider = placesProvider(fetcher, need("GOOGLE_MAPS_API_KEY"), cfg.language, spacingKm);

  if (!demo) {
    console.log(`${targets.length} locations x ${keywords.length} search phrases x ${size * size} points = ${requests} billed requests to ${provider.label}.`);
    if (flag("dry-run")) return;
    if (requests > 100 && !flag("yes")) {
      console.log("That is more than 100 requests. Run again with --yes to go ahead, or narrow it with --location or --keyword.");
      return;
    }
  }

  const sisters = sisterMap(open, placeIdOf, site.dataset.brand.name);
  const runs: GridRun[] = [];
  let done = 0;
  for (const location of targets) {
    for (const keyword of keywords) {
      runs.push(await runGrid(provider, location, placeIdOf(location)!, keyword, size, spacingKm, sisters, () => {
        done++;
        if (!demo) process.stdout.write(`\r${done} of ${requests} searches`);
      }));
    }
  }
  if (!demo) process.stdout.write("\n");

  const historyFile = join(stateDir, "grid.json");
  const history = demo ? {} : readJson<GridHistory>(historyFile, {});
  const meta = { brand: site.dataset.brand.name, provider: provider.label, date: site.today, synthetic: demo };
  write(reportsDir, "grid.md", gridMarkdown(runs, meta, history));
  write(reportsDir, "grid.html", gridHtml(runs, meta, history));
  if (!demo) {
    for (const run of runs) {
      const s = summarize(run);
      history[historyKey(run)] = { date: site.today, averageRank: s.averageRank, top3Share: s.top3Share };
    }
    write(stateDir, "grid.json", JSON.stringify(history, null, 2));
  }
  const top3 = runs.reduce((sum, run) => sum + summarize(run).top3, 0);
  const points = runs.reduce((sum, run) => sum + run.cells.length, 0);
  console.log(`${runs.length} grids, in the top 3 at ${top3} of ${points} points  ->  reports/grid.html and reports/grid.md`);
  if (skipped.length > 0) console.log(`Skipped, no place_id: ${skipped.map((l) => l.id).join(", ")}`);
  if (demo) console.log("These ranks are synthetic example data. Remove --demo and add a key for real results.");
}

async function answers(): Promise<void> {
  const site = loadSite();
  const demo = flag("demo");
  const cfg = site.config.answers;
  const only = option("location");
  const runs = Number(option("runs") ?? cfg.runs);
  if (!Number.isInteger(runs) || runs < 1 || runs > 20) {
    console.error("--runs must be a whole number from 1 to 20.");
    process.exit(2);
  }
  const open = liveLocations(site.dataset).filter((l) => l.status === "open");
  const targets = open.filter((l) => !only || l.id === only);
  if (targets.length === 0) {
    console.error(only ? `No open location has the id "${only}".` : "There are no open locations to ask about.");
    process.exit(2);
  }
  const wanted = [...new Set((option("engine")?.split(",").map((e) => e.trim()).filter(Boolean) ?? cfg.engines) as string[])];
  if (!demo && wanted.length === 0) {
    console.error("No assistant chosen. List at least one under answers.engines in mlseo.config.ts, or pass --engine openai.");
    process.exit(2);
  }
  for (const id of wanted) {
    if (!["openai", "perplexity", "gemini"].includes(id)) {
      console.error(`Unknown assistant "${id}". Use openai, perplexity or gemini.`);
      process.exit(2);
    }
  }
  const engineCount = demo ? 1 : wanted.length;
  const plan = targets.map((location) => ({ location, prompts: promptsFor(site, location, cfg.prompts) }));
  const questions = plan.reduce((sum, p) => sum + p.prompts.length, 0) * engineCount * runs;
  if (questions === 0) {
    console.error("No questions. Add them under answers.prompts in mlseo.config.ts.");
    process.exit(2);
  }
  if (!demo) {
    console.log(`${targets.length} locations, ${engineCount} assistant${engineCount === 1 ? "" : "s"}, ${runs} run${runs === 1 ? "" : "s"} per question = ${questions} billed questions.`);
    if (flag("dry-run")) {
      for (const p of plan.slice(0, 3)) for (const prompt of p.prompts) console.log(`  ${p.location.id}: ${prompt}`);
      return;
    }
    if (questions > 40 && !flag("yes")) {
      console.log("That is more than 40 questions. Run again with --yes to go ahead, or narrow it with --location or --engine.");
      return;
    }
  }
  // Keys are read only now, so --dry-run works before any key is set.
  const engines: AnswerEngine[] = demo
    ? [syntheticEngine(site, open)]
    : wanted.map((id) => {
        if (id === "openai") return openAiEngine(fetcher, need("OPENAI_API_KEY"), cfg.models.openai);
        if (id === "perplexity") return perplexityEngine(fetcher, need("PERPLEXITY_API_KEY"), cfg.models.perplexity);
        return geminiEngine(fetcher, need("GEMINI_API_KEY"), cfg.models.gemini);
      });
  const run: AnswerRun = { results: [], failures: [] };
  let done = 0;
  for (const { location, prompts } of plan) {
    await askAbout(site, engines, location, open, liveUrl(site, location), prompts, runs, run, () => {
      done++;
      if (!demo) process.stdout.write(`\r${done} of ${questions} questions`);
    });
    if (run.stopped) break;
  }
  if (!demo) process.stdout.write("\n");
  const results: AnswerResult[] = run.results;
  const historyFile = join(stateDir, "answers.json");
  const history = demo ? {} : readJson<AnswerHistory>(historyFile, {});
  write(reportsDir, "answers.md", answersMarkdown(results, { brand: site.dataset.brand.name, date: site.today, synthetic: demo, runs, failures: run.failures, ...(run.stopped ? { stopped: run.stopped } : {}) }, history));
  if (!demo) {
    write(reportsDir, "answers.json", JSON.stringify({ results, failures: run.failures }, null, 2));
    // Only a complete run of every location is kept as the figure later runs are compared with.
    if (!only && !run.stopped && run.failures.length === 0) write(stateDir, "answers.json", JSON.stringify({ ...history, ...historyUpdate(results, site.today) }, null, 2));
  }
  if (run.failures.length > 0) {
    console.log(`${run.failures.length} question${run.failures.length === 1 ? "" : "s"} got no answer: ${run.failures[0]!.error.slice(0, 200)}`);
    process.exitCode = 1;
  }
  if (run.stopped) console.log("The run stopped early. The report holds the answers received before that.");
  const s = share(results);
  console.log(`${s.answers} answers read, the location was named in ${s.named}, a sister location instead in ${s.sister}  ->  reports/answers.md`);
  if (demo) console.log("These answers are synthetic example data. Remove --demo and add a key to ask real assistants.");
}

async function entity(): Promise<void> {
  const site = loadSite();
  const { brand } = site.dataset;
  const open = liveLocations(site.dataset).filter((l) => l.status === "open");
  const withProfiles = open.filter((l) => l.profiles.length > 0);
  const matches = await findEntities(fetcher, brand.name, site.config.site.locale.slice(0, 2));
  const listed = (url: string) => brand.sameAs.some((same) => same.replace(/^http:/, "https:").replace(/\/+$/, "") === url.replace(/^http:/, "https:").replace(/\/+$/, ""));
  const lines = [
    "# Entity check",
    "",
    `Brand: ${brand.name}${brand.legalName ? ` (${brand.legalName})` : ""}`,
    "",
    "## Brand profiles in brand.json (sameAs)",
    "",
    brand.sameAs.length === 0 ? "None. Nothing ties the website to the brand's other profiles." : brand.sameAs.map((url) => `- ${url}`).join("\n"),
    "",
    "## Wikidata",
    "",
    matches.length === 0
      ? `No entry is named "${brand.name}". Most local businesses have none, and that is normal. An entry is only worth creating when independent sources have written about the business.`
      : "Entries with this name. Only add one to sameAs after you have opened it and confirmed it is your business.\n\n| Entry | Description | In sameAs |\n| --- | --- | --- |\n" +
        matches.map((m) => `| [${m.label} (${m.id})](${m.url}) | ${m.description || ""} | ${listed(m.url) ? "yes" : "no"} |`).join("\n"),
    "",
    "## Location profiles",
    "",
    `${withProfiles.length} of ${open.length} open locations list their own profiles on other platforms in the \`profiles\` column.`,
    ...(withProfiles.length < open.length ? ["", "Without any: " + open.filter((l) => l.profiles.length === 0).map((l) => l.id).join(", ")] : []),
    "",
  ];
  write(reportsDir, "entity.md", lines.join("\n"));
  console.log(`${brand.sameAs.length} brand profiles listed, ${matches.length} Wikidata entries with this name, ${withProfiles.length} of ${open.length} locations list their own profiles  ->  reports/entity.md`);
}

/** The options each gbp command takes, and whether each takes a value. Anything else is refused. */
const GBP_OPTIONS: Record<string, Record<string, boolean>> = {
  import: {},
  diff: { only: true, location: true },
  apply: { yes: false, only: true, location: true, "allow-removals": true },
};
const SYNC_FIELDS: SyncField[] = ["phone", "website", "hours", "special-hours", "address"];

/** The gbp arguments, checked before anything is read or written. An option gbp would ignore is an error. */
function gbpArgs() {
  const explicit = args[1] !== undefined && !args[1].startsWith("--");
  const sub = explicit ? args[1]! : "diff";
  const allowed = GBP_OPTIONS[sub];
  if (!allowed) throw new Error(`Unknown command "gbp ${sub}". Use gbp diff, gbp apply or gbp import.`);
  const given = new Map<string, string>();
  const rest = args.slice(explicit ? 2 : 1);
  for (let i = 0; i < rest.length; i++) {
    const arg = rest[i]!;
    const name = arg.slice(2);
    if (!arg.startsWith("--") || !(name in allowed)) {
      const valid = Object.keys(allowed).map((o) => `--${o}`);
      throw new Error(`gbp ${sub} does not take "${arg}". ${valid.length > 0 ? `It takes ${valid.join(", ")}.` : "It takes no options."}`);
    }
    if (given.has(name)) throw new Error(`--${name} is given twice. Give it once${allowed[name] ? ", with the values separated by commas" : ""}.`);
    if (!allowed[name]) {
      given.set(name, "");
      continue;
    }
    const value = rest[++i];
    if (value === undefined || value.startsWith("--")) throw new Error(`--${name} needs a value.`);
    given.set(name, value);
  }
  const only = (given.get("only") ?? "phone,website,hours").split(",").map((f) => f.trim()) as SyncField[];
  const unknown = only.filter((f) => !SYNC_FIELDS.includes(f));
  if (unknown.length > 0) throw new Error(`--only does not know "${unknown.join(", ")}". Choose from ${SYNC_FIELDS.join(", ")}.`);
  const approvals = given.has("allow-removals") ? parseRemovalApprovals(given.get("allow-removals")!) : new Map<string, string[]>();
  if (approvals.size > 0 && !only.includes("special-hours")) throw new Error("--allow-removals approves the removal of holiday days. Add --only special-hours.");
  return { sub, only, location: given.get("location"), approvals, apply: sub === "apply" && given.has("yes") };
}

async function gbp(): Promise<void> {
  const { sub, only, location: onlyLocation, approvals, apply } = gbpArgs();

  if (sub === "import") {
    const account = need("GBP_ACCOUNT");
    const remote = await listGbpLocations(fetcher, await gbpAccessToken(fetcher), account);
    const site = loadSite();
    const rows = remote.map((listing) => listingToRow(listing, site.dataset.brand.name, new Date().toISOString().slice(0, 10)));
    const file = write(join(root, "data"), "locations.from-gbp.csv", toCsv(LOCATION_COLUMNS, rows));
    console.log(`Wrote ${rows.length} listings to ${file.replace(root + "/", "")}.`);
    console.log("Review it, fill in local_intro and review_by for each row, then rename it to locations.csv.");
    return;
  }

  const site = loadSite();
  const inRun = liveLocations(site.dataset).filter((l) => l.status !== "coming-soon");
  if (onlyLocation && !inRun.some((l) => l.id === onlyLocation)) throw new Error(`--location ${onlyLocation}: no location in the data with that id can be synced. Check the id column.`);
  const account = need("GBP_ACCOUNT");
  const token = await gbpAccessToken(fetcher);
  const remote = await listGbpLocations(fetcher, token, account);
  const all = matchListings(inRun, remote);
  const chosen = (l: Location) => !onlyLocation || l.id === onlyLocation;
  const matched = all.matched.filter((m) => chosen(m.location));
  const unmatchedRows = all.unmatchedRows.filter(chosen);
  // With --location, the other listings belong to other rows, not to no row.
  const unmatchedListings = onlyLocation ? [] : all.unmatchedListings;
  const problems = approvalProblems(approvals, matched, remote);
  if (problems.length > 0) throw new Error(`Nothing was sent. ${problems.join(" ")}`);

  const counts = { requested: 0, submitted: 0, held: 0 };
  const holds: { location: Location; hold: SpecialHoursHold }[] = [];
  const body: string[] = [];
  let differing = 0;
  let failure = "";
  for (const { location, listing } of matched) {
    const pageUrl = absolute(site, paths.location(location));
    const diffs = diffListing(location, listing, pageUrl, site.config.listings.websiteParams, site.today);
    if (diffs.length === 0) continue;
    differing++;
    const approved = approvals.get(location.id) ?? [];
    const hold = specialHoursHold(location, diffs, only, site.today, approved);
    const patch = buildPatch(location, diffs, only, pageUrl, site.config.listings.websiteParams, site.today, approved);
    if (diffs.some((d) => only.includes(d.field))) counts.requested++;
    if (hold) {
      counts.held++;
      holds.push({ location, hold });
    }
    let outcome = "would be submitted";
    if (patch && apply) {
      if (failure) outcome = "not sent: an earlier update failed";
      else {
        try {
          await applyPatch(fetcher, token, listing.name, patch);
          counts.submitted++;
          outcome = "submitted";
        } catch (error) {
          failure = `${location.id}: ${(error as Error).message}`;
          outcome = "failed, see the end of the report";
        }
      }
    } else if (patch) counts.submitted++;

    body.push(`## ${location.name} (${location.id})`, "", "| Field | Data | Listing now | Action |", "| --- | --- | --- | --- |");
    for (const diff of diffs) {
      const action = !only.includes(diff.field) ? "not in scope" : diff.field === "special-hours" && hold ? "held back, see below" : outcome;
      body.push(`| ${diff.field} | ${diff.ours} | ${diff.theirs} | ${action} |`);
      if (diff.days) console.log(`${location.id.padEnd(14)} ${diff.field}, from ${diff.days.from}\n${specialDaysLines(diff.days).map((line) => " ".repeat(24) + line).join("\n")}`);
      else console.log(`${location.id.padEnd(14)} ${diff.field.padEnd(8)} data: ${diff.ours}\n${" ".repeat(24)}listing: ${diff.theirs}`);
    }
    body.push("");
    const days = diffs.find((d) => d.field === "special-hours")?.days;
    if (days) body.push(...specialDaysMarkdown(days), "");
    if (hold) {
      body.push(holdParagraph(hold), "");
      console.log(`${" ".repeat(24)}held back: ${holdSummary(hold)}`);
    } else if (days && only.includes("special-hours") && days.removed.length > 0) {
      body.push(`**Removal approved.** ${dayList(days.removed)} ${apply ? "was submitted for removal" : "would be submitted for removal"}, as approved with --allow-removals.`, "");
      console.log(`${" ".repeat(24)}removal approved with --allow-removals`);
    }
  }

  const would = apply ? "Submitted" : "Would be submitted";
  const lines = [
    "# Google Business Profile sync",
    "",
    `Fields in scope: ${only.join(", ")}.${onlyLocation ? ` Only ${onlyLocation}.` : ""}${approvals.size > 0 ? ` Removals approved: ${[...approvals].map(([id, dates]) => `${id} ${dates.join(", ")}`).join("; ")}.` : ""}`,
    "",
    `| Matched | Requested | ${would} | Held back |`,
    "| --- | --- | --- | --- |",
    `| ${matched.length} | ${counts.requested} | ${counts.submitted} | ${counts.held} |`,
    "",
    "Requested: locations where a field in scope differs. Held back: locations whose holiday hours were not sent; their other fields go as shown below.",
    ...(apply ? ["Submitted: handed to Google, which reviews each edit before it shows and can reject it. Run `npm run mlseo gbp diff` later to see what changed."] : []),
    "",
    ...body,
  ];
  if (holds.length > 0) lines.push(...heldSection(holds, apply));
  if (failure) lines.push("## Stopped", "", `Sending stopped after an error at ${failure}`, "", `${counts.submitted} update${counts.submitted === 1 ? " was" : "s were"} submitted before it. Run \`npm run mlseo gbp diff\` to see what is still different before trying again.`, "");
  if (unmatchedRows.length > 0) lines.push("## Rows with no listing", "", ...unmatchedRows.map((l) => `- ${l.id} (${l.name}): set the listing's store code to "${l.id}", or put its place id in place_id.`), "");
  if (unmatchedListings.length > 0) lines.push("## Listings with no row", "", ...unmatchedListings.map((g) => `- ${g.title ?? g.name} (${g.storeCode ?? "no store code"})`), "");
  write(reportsDir, "gbp-sync.md", lines.join("\n"));

  console.log(`\n${matched.length} matched, ${counts.requested} requested, ${counts.submitted} ${apply ? "submitted" : "would be submitted"}, ${counts.held} held back  ->  reports/gbp-sync.md`);
  console.log(`${differing} with differences, ${unmatchedRows.length} rows and ${unmatchedListings.length} listings unmatched.`);
  if (holds.length > 0) console.log("Holiday hours were held back where they would remove a day or cannot be sent. What to do is at the end of reports/gbp-sync.md.");
  if (failure) {
    console.error(`Sending stopped after an error at ${failure}`);
    console.error(`${counts.submitted} update${counts.submitted === 1 ? " was" : "s were"} submitted before it. Run gbp diff to see what is still different before trying again.`);
  } else if (apply) console.log(`Submitted ${counts.submitted} update${counts.submitted === 1 ? "" : "s"}. Google reviews each edit before it shows, which can take a few days, and can reject it.`);
  else if (sub === "apply") console.log("Nothing was submitted. Add --yes to send these updates to Google Business Profile.");
  else if (differing > 0) console.log("Nothing was submitted. To send the data's values: npm run mlseo gbp apply -- --yes");
  // 0: preview, or every requested update submitted. 2: an apply that held something back. 1: a failure.
  process.exitCode = failure ? 1 : apply && counts.held > 0 ? 2 : 0;
}

/** "2027-01-01" or "2026-12-31 and 2027-01-01" or "2026-12-24, 2026-12-31 and 2027-01-01". */
function dayList(days: { date: string }[] | string[]): string {
  const dates = days.map((d) => (typeof d === "string" ? d : d.date));
  return dates.length < 2 ? dates.join("") || "nothing" : `${dates.slice(0, -1).join(", ")} and ${dates[dates.length - 1]}`;
}

/** The command that approves exactly the days a location's update would remove now. */
const approvalCommand = (id: string, removed: SpecialDayChange[]) =>
  `npm run mlseo gbp apply -- --yes --only special-hours --location ${id} --allow-removals ${removed.map((d) => `${id}=${d.date}`).join(",")}`;

function holdSummary(hold: SpecialHoursHold): string {
  if (hold.reason === "unsendable") return hold.days.map((d) => `${d.text} ${d.side === "data" ? "in the data" : "on the listing"} ${d.why}`).join("; ");
  if (hold.reason === "removals") return `the update would remove ${dayList(hold.removed)}`;
  return `the days to remove changed since the review (approved ${dayList(hold.approved)}, now ${dayList(hold.removed)})`;
}

function holdParagraph(hold: SpecialHoursHold): string {
  if (hold.reason === "unsendable") {
    return "**Holiday hours held back.** Business Profile takes each holiday period on its own date and shorter than 24 hours, and this kit does not write periods that run past midnight. Sending could put a wrong date or time on the listing, or delete a period that may still be in effect. Change this location's holiday hours on Business Profile by hand. Approving removals does not change this.";
  }
  if (hold.reason === "removals") return `**Holiday hours held back.** The update would remove ${dayList(hold.removed)} from the listing. See "Held back" at the end.`;
  return `**Holiday hours held back: the days to remove changed since the review.** Approved: ${dayList(hold.approved)}. The update would now remove: ${dayList(hold.removed)}. Check the list again and approve exactly those dates.`;
}

function heldSection(holds: { location: Location; hold: SpecialHoursHold }[], apply: boolean): string[] {
  return [
    "## Held back",
    "",
    `Holiday hours ${apply ? "were not" : "would not be"} sent to these locations. Their other fields go as shown above.`,
    "",
    ...holds.map(({ location, hold }) => {
      const head = `- ${location.name} (${location.id}): ${holdSummary(hold)}.`;
      if (hold.reason === "unsendable") return `${head} Change its holiday hours on Business Profile by hand.`;
      return `${head} If ${hold.removed.length === 1 ? "that day" : "those days"} should go: \`${approvalCommand(location.id, hold.removed)}\``;
    }),
    "",
    "For a day that would be removed, find out which side is right. If the listing is right, add the day to `special_hours` and run `npm run mlseo gbp diff` again. If it should go, use the command shown. An approval covers only the location and dates it names, and only while those are exactly the days that would be removed.",
    "",
  ];
}

/** The holiday hours comparison for the terminal, with removals on the first line. */
function specialDaysLines(days: SpecialHoursComparison): string[] {
  return [
    `would be removed from the listing: ${days.removed.length === 0 ? "none" : days.removed.map((d) => `${d.date} ${d.theirs}`).join("; ")}`,
    ...(days.added.length > 0 ? [`would be added: ${days.added.map((d) => `${d.date} ${d.ours}`).join("; ")}`] : []),
    ...(days.changed.length > 0 ? [`would change: ${days.changed.map((d) => `${d.date} from ${d.theirs} to ${d.ours}`).join("; ")}`] : []),
    ...(days.unsendable.length > 0 ? [`cannot be sent: ${days.unsendable.map((d) => `${d.text} ${d.side === "data" ? "in the data" : "on the listing"} ${d.why}`).join("; ")}`] : []),
  ];
}

/** The holiday hours comparison for the report, with removals in their own list first. */
function specialDaysMarkdown(days: SpecialHoursComparison): string[] {
  const out = [`Holiday hours from ${days.from} on:`, ""];
  if (days.removed.length === 0) out.push("- Nothing would be removed from the listing.", "");
  else out.push("**Would be removed from the listing** (on the listing, not in the data):", "", ...days.removed.map((d) => `- ${d.date} ${d.theirs}`), "");
  if (days.added.length > 0) out.push("Would be added to the listing:", "", ...days.added.map((d) => `- ${d.date} ${d.ours}`), "");
  if (days.changed.length > 0) out.push("Would change on the listing:", "", ...days.changed.map((d) => `- ${d.date}: ${d.theirs} now, ${d.ours} in the data`), "");
  if (days.unsendable.length > 0) out.push("**Cannot be sent** (one holiday period per date cannot hold these):", "", ...days.unsendable.map((d) => `- ${d.side === "data" ? "In the data" : "On the listing"}: ${d.text}, ${d.why}`), "");
  return out.slice(0, -1);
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
  grid               Rank grid around each location for your search phrases  [--demo] [--location id] [--keyword "x"] [--dry-run] [--yes]
  answers            Ask AI assistants what a customer would ask near each location  [--demo] [--location id] [--engine openai,perplexity,gemini] [--runs 2] [--dry-run] [--yes]
  entity             Look the brand up on Wikidata and list which locations have their own profiles (no key needed)
  live               Compare your existing website's location pages with the data, and check AI crawler access  [--location id]
  listings           Compare each location with its public Google listing, with rating and review counts (read only)
  gbp diff           Show where Business Profile listings differ from the data, with holiday hours day by day  [--only ...] [--location id]
  gbp apply --yes    Submit phone, website link and hours to the listings   [--only phone,website,hours,special-hours,address] [--location id]
                     Holiday hours are held back where they would remove a day from a listing, or where a day runs past
                     midnight. Approve exact removals per location: --allow-removals van-kits=2027-01-02,van-mtp=2027-01-03
                     Exit code: 0 when everything requested was submitted (and for diff), 2 when something was held back, 1 on an error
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
    case "grid":
      return grid();
    case "live":
      return live();
    case "answers":
      return answers();
    case "entity":
      return entity();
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
