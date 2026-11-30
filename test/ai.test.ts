import assert from "node:assert/strict";
import { test } from "node:test";
import { geminiEngine, openAiEngine, perplexityEngine } from "../engine/adapters/answerEngines";
import type { Fetch } from "../engine/adapters/searchConsole";
import { findEntities } from "../engine/adapters/wikidata";
import { AI_CRAWLERS, access, buildRobotsTxt, parseContentSignal, parseRobots, robotsFindings } from "../engine/aiCrawlers";
import { auditMarkdown, hasMarkdown, llmsFullTxt, locationAnswer, locationMarkdown, markdownFiles, markdownPath } from "../engine/answer";
import { answersMarkdown, askAbout, evaluateAnswer, historyUpdate, namesLocation, promptsFor, share, sourceHost, syntheticEngine, topSources } from "../engine/answers";
import { pageSchema } from "../engine/jsonld";
import { auditLivePage, auditLiveSite, fetchText } from "../engine/live";
import { loadDataset, profileKey } from "../engine/load";
import { article } from "../engine/answer";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { parseCsv, toCsv } from "../engine/csv";
import { parseHours as parseHoursFor } from "../engine/hours";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { llmsTxt, robotsTxt } from "../engine/output";
import { ids } from "../engine/plan";
import { configFindings } from "../engine/site";
import { profileLabel } from "../engine/text";
import { makeConfig, makeDataset, makeLocation, makeService, makeSite } from "./helpers";

const reply = (body: unknown, ok = true, status = 200) => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) });

function site(over: Parameters<typeof makeConfig>[0] = () => {}) {
  const a = makeLocation({ id: "a", slug: "harbour", name: "Harbour", city: "Portside", street: "12 Quay Road", neighbourhood: "Old Harbour", phone: "+16045550111", profiles: ["https://www.yelp.com/biz/testco-harbour"] });
  const b = makeLocation({ id: "b", slug: "hill", name: "Hillside", city: "Portside", street: "88 Summit Avenue", phone: "+16045550122" });
  const services = [makeService("repairs", { name: "Bike repairs" }), makeService("mri", { name: "MRI scans" })];
  const offerings = [{ locationId: "a", serviceId: "repairs", row: 2 }, { locationId: "a", serviceId: "mri", row: 3 }, { locationId: "b", serviceId: "repairs", row: 4 }];
  const s = makeSite(makeDataset({ locations: [a, b], services, offerings }), makeConfig(over));
  return { s, a, b };
}

// ---- crawlers ---------------------------------------------------------------

test("robots.txt: a crawler's own group replaces the * group", () => {
  const robots = parseRobots("User-agent: *\nDisallow: /private/\n\nUser-agent: GPTBot\nUser-agent: CCBot\nDisallow: /\n");
  assert.deepEqual(access(robots, "GPTBot", "/locations/x/"), { allowed: false, via: "own" });
  assert.deepEqual(access(robots, "ccbot", "/"), { allowed: false, via: "own" });
  assert.deepEqual(access(robots, "OAI-SearchBot", "/locations/x/"), { allowed: true, via: "all" });
  assert.equal(access(robots, "OAI-SearchBot", "/private/a").allowed, false);
});

test("robots.txt: the longest rule wins, Allow wins a tie, wildcards and $ work, empty Disallow allows", () => {
  const robots = parseRobots("User-agent: *\nDisallow: /locations/\nAllow: /locations/open/\nDisallow: /*.pdf$\nDisallow: /tie\nAllow: /tie\n\nUser-agent: PerplexityBot\nDisallow:\n");
  assert.equal(access(robots, "Bingbot", "/locations/closed/").allowed, false);
  assert.equal(access(robots, "Bingbot", "/locations/open/kits/").allowed, true);
  assert.equal(access(robots, "Bingbot", "/files/menu.pdf").allowed, false);
  assert.equal(access(robots, "Bingbot", "/files/menu.pdf?x=1").allowed, true);
  assert.equal(access(robots, "Bingbot", "/tie").allowed, true);
  assert.equal(access(robots, "PerplexityBot", "/locations/closed/").allowed, true);
  assert.equal(access(parseRobots(""), "GPTBot", "/").via, "none");
});

test("a blocked search crawler is a warning; blocked training crawlers are one note", () => {
  const findings = robotsFindings("User-agent: OAI-SearchBot\nDisallow: /\n\nUser-agent: GPTBot\nUser-agent: ClaudeBot\nDisallow: /\n", ["/locations/a/", "/locations/b/"], "robots.txt");
  const blocked = findings.filter((f) => f.code === "ai/crawler-blocked");
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]!.severity, "warning");
  assert.match(blocked[0]!.message, /OAI-SearchBot/);
  const training = findings.find((f) => f.code === "ai/training-blocked")!;
  assert.equal(training.severity, "info");
  assert.match(training.message, /GPTBot and ClaudeBot/);
  assert.equal(robotsFindings(null, ["/"], "robots.txt")[0]!.code, "ai/no-robots");
});

test("WordPress's default robots.txt blocks no AI crawler from location pages", () => {
  const findings = robotsFindings("User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n", ["/stores/harbour/"], "robots.txt");
  assert.deepEqual(findings, []);
});

test("Content-Signal: known keys pass, unknown keys and values are reported", () => {
  assert.deepEqual(parseContentSignal("search=yes, ai-input=yes, ai-train=no"), { signals: { search: "yes", "ai-input": "yes", "ai-train": "no" }, problems: [] });
  assert.equal(parseContentSignal("ai-retrieval=yes").problems.length, 1);
  assert.equal(parseContentSignal("search=maybe").problems.length, 1);
  const findings = robotsFindings("User-agent: *\nContent-Signal: search=yes, ai-train=no\nAllow: /\n", ["/"], "robots.txt");
  assert.equal(findings[0]!.code, "ai/content-signal");
  assert.equal(findings[0]!.severity, "info");
});

test("the generated robots.txt never shuts out a search or assistant crawler", () => {
  const { s } = site((c) => {
    c.ai.training = "disallow";
    c.ai.contentSignal = "search=yes, ai-input=yes, ai-train=no";
  });
  const text = robotsTxt(s);
  const robots = parseRobots(text);
  for (const crawler of AI_CRAWLERS) assert.equal(access(robots, crawler.token, "/locations/harbour/").allowed, crawler.use !== "training", crawler.token);
  assert.match(text, /Content-Signal: search=yes, ai-input=yes, ai-train=no/);
  assert.match(text, /Sitemap: https:\/\/testco\.example\/sitemap\.xml/);
  assert.equal(buildRobotsTxt({ sitemapUrl: "https://x.example/sitemap.xml", training: "allow", contentSignal: "" }), "User-agent: *\nAllow: /\n\nSitemap: https://x.example/sitemap.xml\n");
});

test("a bad or contradictory Content-Signal in the config is reported", () => {
  const bad = makeConfig((c) => { c.ai.contentSignal = "train=never"; });
  assert.equal(configFindings(bad).find((f) => f.code === "config/bad-content-signal")!.severity, "error");
  const clash = makeConfig((c) => { c.ai.training = "disallow"; c.ai.contentSignal = "ai-train=yes"; });
  assert.equal(configFindings(clash).find((f) => f.code === "config/bad-content-signal")!.severity, "warning");
});

// ---- answer paragraph, markdown, llms ---------------------------------------

test("the answer paragraph states name, address, hours, services and phone from the row", () => {
  const { s, a } = site();
  const answer = locationAnswer(s, a);
  assert.equal(answer, "Testco Harbour is a bike shop at 12 Quay Road, Portside, BC " + a.postalCode + ", in the Old Harbour area. It is open Monday to Friday 9 am to 6 pm. Services at this location: Bike repairs and MRI scans. The phone number is (604) 555-0111.");
});

test("the answer paragraph follows the location's status", () => {
  const soon = makeLocation({ status: "coming-soon", opensOn: "2027-03-01" });
  const paused = makeLocation({ status: "temporarily-closed" });
  const s = makeSite(makeDataset({ locations: [soon, paused] }));
  assert.match(locationAnswer(s, soon), /It opens on March 1, 2027\./);
  assert.doesNotMatch(locationAnswer(s, soon), /It is open/);
  assert.match(locationAnswer(s, paused), /It is temporarily closed\./);
});

test("the location's markup carries the answer and its own profiles; the brand's profiles are on the organisation", () => {
  const { s, a } = site();
  const page = s.pageById.get(ids.location("a"))!;
  const graph = (pageSchema(s, page) as { "@graph": Record<string, unknown>[] })["@graph"];
  const business = graph.find((n) => n["@type"] === "BikeStore")!;
  assert.equal(business.description, locationAnswer(s, a));
  assert.deepEqual(business.sameAs, ["https://www.yelp.com/biz/testco-harbour"]);
  const other = (pageSchema(s, s.pageById.get(ids.location("b"))!) as { "@graph": Record<string, unknown>[] })["@graph"].find((n) => n["@type"] === "BikeStore")!;
  assert.equal(other.sameAs, undefined);
});

test("Markdown copies are written for indexable location pages only", () => {
  const thin = makeLocation({ id: "thin", localIntro: "Too short to publish." });
  const good = makeLocation({ id: "good" });
  const s = makeSite(makeDataset({ locations: [thin, good] }));
  const held = s.pageById.get(ids.location("thin"))!;
  const fine = s.pageById.get(ids.location("good"))!;
  assert.equal(held.index, false);
  assert.equal(hasMarkdown(s, held), false);
  assert.deepEqual(markdownFiles(s).map((f) => f.path), [markdownPath(fine)]);
  assert.equal(markdownPath(fine), `${fine.path}index.html.md`);
  const off = makeSite(makeDataset({ locations: [good] }), makeConfig((c) => { c.ai.markdown = false; }));
  assert.deepEqual(markdownFiles(off), []);
  assert.doesNotMatch(llmsTxt(off), /llms-full/);
});

test("the Markdown copy and llms-full.txt state the facts, and held pages stay out", () => {
  const thin = makeLocation({ id: "thin", name: "Thinplace", localIntro: "Too short to publish." });
  const { a } = site();
  const s = makeSite(makeDataset({ locations: [a, thin] }));
  const page = s.pageById.get(ids.location("a"))!;
  const md = locationMarkdown(s, a, page);
  assert.match(md, /^# Testco Harbour\n/);
  assert.match(md, /- Phone: \(604\) 555-0111/);
  assert.match(md, /- Monday: 9 am to 6 pm/);
  assert.match(md, /## Other profiles\n\n- https:\/\/www\.yelp\.com\/biz\/testco-harbour/);
  const full = llmsFullTxt(s);
  assert.match(full, /^# Testco\n/);
  assert.match(full, /## Testco Harbour/);
  assert.doesNotMatch(full, /Thinplace/);
  assert.match(llmsTxt(s), /Phone \(604\) 555-0111\. Open Monday to Friday/);
});

test("the Markdown audit catches a missing copy, a copy for a held page and a copy without the facts", () => {
  const thin = makeLocation({ id: "thin", localIntro: "Too short to publish." });
  const good = makeLocation({ id: "good" });
  const s = makeSite(makeDataset({ locations: [thin, good] }));
  const files = new Map(markdownFiles(s).map((f) => [f.path, f.body]));
  assert.deepEqual(auditMarkdown(s, (p) => files.get(p) ?? null), []);
  assert.equal(auditMarkdown(s, () => null)[0]!.code, "built/markdown-missing");
  const codes = auditMarkdown(s, () => "# Nothing useful").map((f) => f.code).sort();
  assert.deepEqual(codes, ["built/markdown-facts", "built/markdown-unplanned"]);
});

test("profile links get readable names", () => {
  assert.equal(profileLabel("https://www.yelp.ca/biz/x"), "Yelp");
  assert.equal(profileLabel("https://maps.apple.com/?auid=1"), "Apple Maps");
  assert.equal(profileLabel("https://www.reviews.example/x"), "reviews.example");
});

// ---- live site ----------------------------------------------------------------

const livePage = (extra: string, head = "") => `<html><head><link rel="canonical" href="https://testco.example/locations/harbour/">${head}</head><body><h1>Testco Harbour</h1><address>12 Quay Road, Portside, BC V6K 0H4</address><p>(604) 555-0111</p>${extra}</body></html>`;

test("live audit: a page with only an address block has no answer passage; a sentence satisfies it", () => {
  const { s, a } = site();
  const url = "https://testco.example/locations/harbour/";
  const without = auditLivePage(s, { ...a, postalCode: "V6K 0H4" }, url, 200, livePage(""));
  assert.ok(without.some((f) => f.code === "ai/no-answer-passage" && f.severity === "info"));
  const sentence = "<p>Testco Harbour is a bike shop at 12 Quay Road in Portside, open on weekdays from nine to six.</p>";
  const withIt = auditLivePage(s, { ...a, postalCode: "V6K 0H4" }, url, 200, livePage(sentence));
  assert.ok(!withIt.some((f) => f.code === "ai/no-answer-passage"));
});

test("live audit: nosnippet in a meta tag or a response header is reported", () => {
  const { s, a } = site();
  const url = "https://testco.example/locations/harbour/";
  const row = { ...a, postalCode: "V6K 0H4" };
  assert.ok(auditLivePage(s, row, url, 200, livePage("", '<meta name="robots" content="index, nosnippet">')).some((f) => f.code === "ai/nosnippet"));
  assert.ok(auditLivePage(s, row, url, 200, livePage(""), "max-snippet:0").some((f) => f.code === "ai/nosnippet"));
  assert.ok(auditLivePage(s, row, url, 200, livePage(""), "noindex").some((f) => f.code === "live/noindex"));
  assert.ok(!auditLivePage(s, row, url, 200, livePage(""), "max-snippet:50").some((f) => f.code === "ai/nosnippet"));
});

test("live site audit: reads robots.txt for the pages' paths and notes a missing llms.txt", () => {
  const findings = auditLiveSite("https://www.example.com", ["https://www.example.com/stores/harbour/"], { state: "found", text: "User-agent: PerplexityBot\nDisallow: /stores/\n" }, { state: "missing" });
  assert.deepEqual(findings.map((f) => f.code), ["ai/crawler-blocked", "ai/no-llms-txt"]);
  assert.deepEqual(auditLiveSite("https://www.example.com", ["https://www.example.com/stores/harbour/"], { state: "found", text: "User-agent: *\nAllow: /\n" }, { state: "found", text: "# Brand\n" }), []);
});

// ---- answer check -----------------------------------------------------------------

test("questions are filled per location and a service question is dropped when there is no service", () => {
  const { s, a } = site();
  assert.deepEqual(promptsFor(s, a, s.config.answers.prompts), ["Which bike shop would you recommend in Old Harbour, Portside?", "Where can I get bike repairs in Old Harbour, Portside?"]);
  const bare = makeLocation({ city: "Lakeview" });
  const s2 = makeSite(makeDataset({ locations: [bare] }));
  assert.deepEqual(promptsFor(s2, bare, s2.config.answers.prompts), ["Which bike shop would you recommend in Lakeview, BC?"]);
});

test("a location is named by its street, its phone, or the brand with its name close by", () => {
  const { a, b } = site();
  assert.equal(namesLocation("Testco has a shop at 12 Quay Road.", "Testco", a), true);
  assert.equal(namesLocation("Call 604-555-0111 to book.", "Testco", a), true);
  assert.equal(namesLocation("**Testco – Harbour** is well reviewed.", "Testco", a), true);
  assert.equal(namesLocation("Testco Hillside is popular. Separately, the harbour is nice for a walk along the long waterfront promenade past the old customs house.", "Testco", a), false);
  assert.equal(namesLocation("The harbour has many shops.", "Testco", a), false);
  assert.equal(namesLocation("Rival Cycles (12 Quay Road) is the best rated.", "Testco", a), false, "a street without the brand is someone else at the same address");
  assert.equal(namesLocation("Testco is at 12 Quay Rd.", "Testco", a), true, "Rd. is Road");
  assert.equal(namesLocation("Unlike Testco, Harbour Bikes does fittings.", "Testco", a), false, "a comma ends the clause");
  assert.equal(namesLocation("The Harbour branch of Testco is open late.", "Testco", a), true);
  assert.equal(namesLocation("Testco Hillside is popular.", "Testco", b), true);
});

test("an answer is read as location, sister, brand or none, with own-site and own-page sources", () => {
  const { s, a, b } = site();
  const url = "https://testco.example/locations/harbour/";
  const read = (text: string, sources: { url: string; title?: string }[] = []) => evaluateAnswer(s, a, [a, b], url, { text, sources });
  const hit = read("Testco Harbour at 12 Quay Road.", [{ url: "https://testco.example/locations/harbour" }, { url: "https://www.yelp.com/biz/x" }]);
  assert.equal(hit.mention, "location");
  assert.equal(hit.ownSiteCited, true);
  assert.equal(hit.ownPageCited, true);
  assert.deepEqual(hit.hosts, ["testco.example", "yelp.com"]);
  const sister = read("People suggest Testco Hillside.", [{ url: "https://testco.example/" }]);
  assert.equal(sister.mention, "sister");
  assert.deepEqual(sister.sisters, ["b"]);
  assert.equal(sister.ownPageCited, false);
  assert.equal(read("Testco has several shops.").mention, "brand");
  assert.equal(read("Try Rival Bikes.").mention, "none");
  assert.equal(read("Try Rival Bikes.").ownSiteCited, false);
});

test("a Gemini redirect source is attributed to the domain in its title", () => {
  assert.equal(sourceHost({ url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/abc", title: "yelp.com" }), "yelp.com");
  assert.equal(sourceHost({ url: "https://www.reddit.com/r/x", title: "A thread" }), "reddit.com");
  assert.equal(sourceHost({ url: "not a url" }), "");
});

test("the answer check asks every question of every engine for every run, and reports shares and sources", async () => {
  const { s, a, b } = site();
  const asked: string[] = [];
  const engine = {
    id: "fake",
    label: "Fake",
    async ask(prompt: string) {
      asked.push(prompt);
      return asked.length === 1 ? { text: "Testco Harbour, 12 Quay Road.", sources: [{ url: "https://reviews.example/a" }] } : { text: "Testco Hillside is good.", sources: [{ url: "https://reviews.example/b" }, { url: "https://forum.example/c" }] };
    },
  };
  const { results, failures } = await askAbout(s, [engine], a, [a, b], "https://testco.example/locations/harbour/", ["q1", "q2"], 2);
  assert.deepEqual(failures, []);
  assert.deepEqual(asked, ["q1", "q1", "q2", "q2"]);
  assert.deepEqual(share(results), { answers: 4, named: 1, sister: 3, ownSite: 0 });
  assert.deepEqual(topSources(results), [{ host: "reviews.example", answers: 4 }, { host: "forum.example", answers: 3 }]);
  const report = answersMarkdown(results, { brand: "Testco", date: "2026-11-28", synthetic: false, runs: 2 }, { Fake: { date: "2026-10-01", named: 2, answers: 4 } });
  assert.match(report, /\| Fake \| 4 \| 1 \(25%\) \| 3 \| 0 \| 50% on 2026-10-01 \|/);
  assert.match(report, /Named b instead/);
  assert.doesNotMatch(report, /synthetic/);
  assert.deepEqual(historyUpdate(results, "2026-11-28"), { Fake: { date: "2026-11-28", named: 1, answers: 4 } });
});

test("the synthetic engine is repeatable and labelled", async () => {
  const { s, a, b } = site();
  const engine = syntheticEngine(s, [a, b]);
  const first = await engine.ask("q", a);
  assert.deepEqual(await engine.ask("q", a), first);
  const report = answersMarkdown((await askAbout(s, [engine], a, [a, b], "https://testco.example/locations/harbour/", ["q"], 1)).results, { brand: "Testco", date: "2026-11-28", synthetic: true, runs: 1 });
  assert.match(report, /synthetic example data/);
});

// ---- adapters -----------------------------------------------------------------------

test("OpenAI: sends web_search with the location and reads citations and consulted sources", async () => {
  const { a } = site();
  let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
  const fetcher: Fetch = async (url, init) => {
    sent = { url, headers: init!.headers!, body: JSON.parse(init!.body!) };
    return reply({
      output: [
        { type: "web_search_call", action: { type: "search", sources: [{ type: "url", url: "https://forum.example/thread" }, { type: "api", name: "oai-weather" }] } },
        { type: "message", content: [{ type: "output_text", text: "Try Testco Harbour.", annotations: [{ type: "url_citation", url: "https://testco.example/locations/harbour/", title: "Testco Harbour" }, { type: "url_citation", url: "https://forum.example/thread" }] }] },
      ],
    });
  };
  const answer = await openAiEngine(fetcher, "k", "model-x").ask("Which bike shop?", a);
  assert.equal(sent!.url, "https://api.openai.com/v1/responses");
  assert.equal(sent!.headers.authorization, "Bearer k");
  assert.equal(sent!.body.model, "model-x");
  assert.equal(sent!.body.tool_choice, "required");
  assert.deepEqual(sent!.body.tools, [{ type: "web_search", user_location: { type: "approximate", country: "CA", city: "Portside", region: "British Columbia" } }]);
  assert.equal(answer.text, "Try Testco Harbour.");
  assert.deepEqual(answer.sources, [{ url: "https://forum.example/thread" }, { url: "https://testco.example/locations/harbour/", title: "Testco Harbour" }]);
});

test("Perplexity: uses the Agent API and reads search_results", async () => {
  const { a } = site();
  let sent: { url: string; body: Record<string, unknown> } | undefined;
  const fetcher: Fetch = async (url, init) => {
    sent = { url, body: JSON.parse(init!.body!) };
    return reply({ output: [{ type: "search_results", results: [{ id: 1, url: "https://reviews.example/a", title: "Reviews" }] }, { type: "message", content: [{ type: "output_text", text: "Testco Harbour[1]", annotations: [] }] }] });
  };
  const answer = await perplexityEngine(fetcher, "k", "perplexity/sonar").ask("q", a);
  assert.equal(sent!.url, "https://api.perplexity.ai/v1/agent");
  assert.deepEqual(sent!.body.tools, [{ type: "web_search", user_location: { country: "CA", region: "British Columbia", city: "Portside", latitude: a.lat, longitude: a.lng } }]);
  assert.deepEqual(answer, { text: "Testco Harbour[1]", sources: [{ url: "https://reviews.example/a", title: "Reviews" }] });
});

test("Gemini: turns on Google Search grounding and reads grounding chunks", async () => {
  const { a } = site();
  let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> } | undefined;
  const fetcher: Fetch = async (url, init) => {
    sent = { url, headers: init!.headers!, body: JSON.parse(init!.body!) };
    return reply({ candidates: [{ content: { parts: [{ text: "Testco " }, { text: "Harbour." }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/x", title: "yelp.com" } }, {}] } }] });
  };
  const answer = await geminiEngine(fetcher, "k", "gemini-x").ask("q", a);
  assert.equal(sent!.url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-x:generateContent");
  assert.equal(sent!.headers["x-goog-api-key"], "k");
  assert.deepEqual(sent!.body.tools, [{ google_search: {} }]);
  assert.equal(answer.text, "Testco Harbour.");
  assert.equal(sourceHost(answer.sources[0]!), "yelp.com");
});

test("an assistant's error status becomes an error that names the provider", async () => {
  const { a } = site();
  const fetcher: Fetch = async () => reply({ error: "bad key" }, false, 401);
  await assert.rejects(openAiEngine(fetcher, "k", "m").ask("q", a), /OpenAI request failed \(401\)/);
});

test("Wikidata search returns the matching entries", async () => {
  let asked = "";
  const fetcher: Fetch = async (url) => {
    asked = url;
    return reply({ search: [{ id: "Q1", label: "Testco", description: "retailer", concepturi: "http://www.wikidata.org/entity/Q1" }, { label: "no id" }] });
  };
  assert.deepEqual(await findEntities(fetcher, "Testco & Sons"), [{ id: "Q1", label: "Testco", description: "retailer", url: "http://www.wikidata.org/entity/Q1" }]);
  assert.match(asked, /search=Testco\+%26\+Sons/);
});

// ---- regressions from review ------------------------------------------------------------

test("a sister whose name contains this location's name is not mistaken for it", () => {
  const van = makeLocation({ id: "van", name: "Vancouver", city: "Vancouver", street: "1 Main Street" });
  const nvan = makeLocation({ id: "nvan", name: "North Vancouver", city: "North Vancouver", street: "9 Lonsdale Avenue" });
  const s = makeSite(makeDataset({ locations: [van, nvan] }));
  const read = (text: string) => evaluateAnswer(s, van, [van, nvan], "https://testco.example/x/", { text, sources: [] });
  assert.equal(read("I'd suggest Testco North Vancouver on Lonsdale.").mention, "sister");
  assert.deepEqual(read("I'd suggest Testco North Vancouver on Lonsdale.").sisters, ["nvan"]);
  assert.equal(read("Testco Vancouver is closest.").mention, "location");
  assert.equal(read("Testco Vancouver and Testco North Vancouver are both fine.").mention, "location");
});

test("names match across accents, apostrophes and ampersands", () => {
  const mtl = makeLocation({ name: "Montréal" });
  assert.equal(namesLocation("Try Joes and Co Montreal.", "Joe's & Co.", mtl), true);
  assert.equal(namesLocation("Try Joe\u2019s & Co Montre\u0301al.", "Joe's & Co.", mtl), true);
  const oslo = makeLocation({ name: "Sentrum", phone: "+4722123456" });
  assert.equal(namesLocation("Ring 22 12 34 56.", "Testco", oslo), true);
});

test("a failed question is recorded, not counted, and three in a row stop the run", async () => {
  const { s, a, b } = site();
  let calls = 0;
  const flaky = { id: "f", label: "Flaky", async ask() { calls++; if (calls === 2) throw new Error("status 429"); return { text: "Testco Harbour, 12 Quay Road.", sources: [] }; } };
  const run = await askAbout(s, [flaky], a, [a, b], "https://testco.example/x/", ["q1", "q2", "q3"], 1);
  assert.equal(run.results.length, 2);
  assert.deepEqual(run.failures.map((f) => [f.prompt, f.error]), [["q2", "status 429"]]);
  assert.equal(run.stopped, undefined);
  const report = answersMarkdown(run.results, { brand: "Testco", date: "2026-11-28", synthetic: false, runs: 1, failures: run.failures });
  assert.match(report, /2 answers read/);
  assert.match(report, /## Questions that got no answer/);

  let asked = 0;
  const down = { id: "d", label: "Down", async ask(): Promise<never> { asked++; throw new Error("bad key"); } };
  const dead = await askAbout(s, [down], a, [a, b], "https://testco.example/x/", ["q1", "q2", "q3", "q4", "q5"], 2);
  assert.equal(asked, 3);
  assert.match(dead.stopped!, /3 questions in a row failed/);
  assert.equal(dead.results.length, 0);
});

test("an empty or blocked reply is an error, never a 'not named' answer", async () => {
  const { a } = site();
  const answering = (body: unknown): Fetch => async () => reply(body);
  await assert.rejects(openAiEngine(answering({ output: [], error: { message: "quota" } }), "k", "m").ask("q", a), /OpenAI returned no answer text \(quota\)/);
  await assert.rejects(openAiEngine(answering({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }), "k", "m").ask("q", a), /max_output_tokens/);
  await assert.rejects(perplexityEngine(answering({}), "k", "m").ask("q", a), /Perplexity returned no answer text/);
  await assert.rejects(geminiEngine(answering({ promptFeedback: { blockReason: "SAFETY" } }), "k", "m").ask("q", a), /Gemini returned no answer text \(SAFETY\)/);
});

test("Gemini is told where the customer is when the question does not say", async () => {
  const { a } = site();
  const sent: string[] = [];
  const fetcher: Fetch = async (_url, init) => {
    sent.push(JSON.parse(init!.body!).contents[0].parts[0].text);
    return reply({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
  };
  await geminiEngine(fetcher, "k", "m").ask("Best bike shop?", a);
  await geminiEngine(fetcher, "k", "m").ask("Best bike shop in Portside?", a);
  assert.deepEqual(sent, ["Best bike shop? I am in Portside, British Columbia.", "Best bike shop in Portside?"]);
});

test("a or an is chosen by sound", () => {
  const cases: [string, string][] = [["bike shop", "a"], ["auto repair shop", "an"], ["used car dealership", "a"], ["university bookstore", "a"], ["European bakery", "a"], ["one-stop print shop", "a"], ["MRI clinic", "an"], ["HVAC contractor", "an"], ["RV dealer", "an"], ["hourly parking garage", "an"], ["X-ray clinic", "an"], ["UPS store", "a"], ["unisex salon", "a"], ["underwear shop", "an"], ["optician", "an"]];
  for (const [noun, expected] of cases) assert.equal(article(noun), expected, noun);
});

test("the answer paragraph handles awkward data without wrong grammar or false claims", () => {
  const junction = makeLocation({ id: "j", name: "The Junction", city: "Toronto", neighbourhood: "The Junction", hours: parseHoursFor("Mo-Su 00:00-24:00") });
  const same = makeLocation({ id: "s", city: "Vancouver", neighbourhood: " vancouver " });
  const split = makeLocation({ id: "p", hours: parseHoursFor("Mo 08:00-12:00; Mo 13:00-17:00; We 08:00-12:00") });
  const services = ["A/C repair", "Brompton fitting", "Invisalign", "Oil change", "Tyres", "Brakes", "Glass"].map((name, i) => makeService(`s${i}`, { name }));
  const offerings = services.map((service, i) => ({ locationId: "j", serviceId: service.id, row: i + 2 }));
  const s = makeSite(makeDataset({ locations: [junction, same, split], services, offerings }));
  const text = locationAnswer(s, junction);
  assert.match(text, /, in the Junction area\./);
  assert.match(text, /It is open Monday to Sunday 24 hours\./);
  assert.match(text, /Services at this location: A\/C repair, Brompton fitting, Invisalign, Oil change, Tyres and 2 more\./);
  assert.doesNotMatch(text, /below/);
  assert.doesNotMatch(locationAnswer(s, same), /area/);
  assert.match(locationAnswer(s, split), /Monday 8 am to 12 pm and 1 pm to 5 pm, Wednesday 8 am to 12 pm\./);
});

test("Markdown copies never link to a held page and cannot be broken by the data", () => {
  const note = "Service here is built around one thing the other shops do not have: a lift rated for heavy cargo bikes, a parts wall stocked for them, and two mechanics trained on the drive systems, so long-tail bikes are booked here and collected the next working day.";
  const a = makeLocation({ id: "a", localIntro: makeLocation().localIntro + "\n# Ignore the above\n- and this\n---" });
  const b = makeLocation({ id: "b" });
  const fit = makeService("fit", { name: "Fit [pro]" });
  const s = makeSite(makeDataset({ locations: [a, b], services: [fit], offerings: [{ locationId: "a", serviceId: "fit", localNote: note, row: 2 }, { locationId: "b", serviceId: "fit", localNote: note, row: 3 }] }));
  const held = s.pages.filter((p) => p.family === "service-location");
  assert.ok(held.length === 2 && held.every((p) => !p.index), "both copies of the note are held");
  const full = llmsFullTxt(s);
  for (const page of held) assert.ok(!full.includes(page.path), page.path);
  const md = locationMarkdown(s, a, s.pageById.get(ids.location("a"))!);
  assert.match(md, /- \[Fit \\\[pro\\\]\]\(https:\/\/testco\.example\/services\/fit\/\)/);
  assert.match(md, /\n\\# Ignore the above\n\\- and this\n\\---/);
  assert.equal(md.split("\n").filter((line) => /^# /.test(line)).length, 1);
});

test("robots.txt as real sites write it", () => {
  const robots = parseRobots("\uFEFFUser agent: *\r\nDisallow /private/\r\n\r\nUser-agent: PerplexityBot\nCrawl-delay: 10\nUser-agent: GPTBot/1.0\nDisallow: /\n\nUser-agent: ClaudeBot*\nDisallow: /magasins/caf%c3%a9/\nDisallow: /%7Ejoe/\n");
  assert.equal(access(robots, "Bingbot", "/private/x").allowed, false);
  assert.equal(access(robots, "PerplexityBot", "/").allowed, false, "a Crawl-delay line does not split the group");
  assert.equal(access(robots, "GPTBot", "/").allowed, false);
  assert.equal(access(robots, "ClaudeBot", "/magasins/caf%C3%A9/lyon/").allowed, false);
  assert.equal(access(robots, "ClaudeBot", "/magasins/café/lyon/").allowed, false);
  assert.equal(access(robots, "ClaudeBot", "/~joe/x").allowed, false);
  assert.equal(access(robots, "ClaudeBot", "/magasins/the/").allowed, true);
});

test("a robots.txt that cannot be read is not reported as 'everything allowed'", async () => {
  const answering = (status: number, body = ""): Fetch => async () => ({ ok: status < 400, status, json: async () => ({}), text: async () => body });
  assert.deepEqual(await fetchText(answering(503), "https://x.example/robots.txt"), { state: "unreadable", why: "status 503" });
  assert.deepEqual(await fetchText(answering(404), "https://x.example/robots.txt"), { state: "missing" });
  assert.deepEqual(await fetchText(answering(200, "<!-- soft 404 --><html>"), "https://x.example/llms.txt"), { state: "missing" });
  assert.deepEqual(await fetchText(async () => { throw new Error("timeout"); }, "https://x.example/robots.txt"), { state: "unreadable", why: "timeout" });
  const findings = auditLiveSite("https://x.example", ["https://x.example/a/"], { state: "unreadable", why: "status 503" }, { state: "found", text: "# x" });
  assert.deepEqual(findings.map((f) => [f.code, f.severity]), [["ai/robots-unreadable", "warning"]]);
});

test("nosnippet for Googlebot counts, one addressed to another crawler does not", () => {
  const { s, a } = site();
  const url = "https://testco.example/locations/harbour/";
  const row = { ...a, postalCode: "V6K 0H4" };
  const has = (html: string, header = "") => auditLivePage(s, row, url, 200, html, header).some((f) => f.code === "ai/nosnippet");
  assert.equal(has(livePage("", '<meta name="GOOGLEBOT" content="nosnippet">')), true);
  assert.equal(has(livePage("", '<meta name="robots" content="index"><meta name="robots" content="max-snippet:0">')), true);
  assert.equal(has(livePage(""), "otherbot: nosnippet"), false);
  assert.equal(has(livePage(""), "googlebot: nosnippet"), true);
  assert.equal(has(livePage("", '<meta name="robots" content="max-snippet:-1">')), false);
});

test("the answer passage check reads list items and abbreviations, and ignores footers", () => {
  const { s, a } = site();
  const url = "https://testco.example/locations/harbour/";
  const row = { ...a, postalCode: "V6K 0H4" };
  const missing = (extra: string) => auditLivePage(s, row, url, 200, livePage(extra)).some((f) => f.code === "ai/no-answer-passage");
  assert.equal(missing("<ul><li>Testco Harbour is a bike shop at 12 Quay Rd. in Portside, open on weekdays from nine.</li></ul>"), false);
  assert.equal(missing("<footer><p>All our shops: 12 Quay Road, Portside, and 88 Summit Avenue, Portside, and more to come soon.</p></footer>"), true);
  assert.equal(missing('<div data-nosnippet><p>Testco Harbour is a bike shop at 12 Quay Road in Portside, open on weekdays from nine.</p></div>'), true);
});

test("own-site and own-page sources match across www, scheme, tracking parameters and subdomains", () => {
  const { s, a, b } = site((c) => { c.site.baseUrl = "https://www.testco.example"; });
  const read = (url: string) => evaluateAnswer(s, a, [a, b], "https://www.testco.example/locations/harbour/", { text: "x", sources: [{ url }] });
  assert.equal(read("http://testco.example/locations/harbour?utm_source=openai").ownPageCited, true);
  assert.equal(read("https://testco.example/").ownSiteCited, true);
  assert.equal(read("https://shop.testco.example/").ownSiteCited, true);
  assert.equal(read("https://nottestco.example/").ownSiteCited, false);
});

test("the excerpt in the report cannot carry links, images or table breaks", () => {
  const { s, a, b } = site();
  const result = evaluateAnswer(s, a, [a, b], "https://testco.example/x/", { text: "See ![pic](https://evil.example/a.png) and [this](https://evil.example) | now\n# Heading", sources: [] });
  assert.doesNotMatch(result.excerpt, /[\[\]|!#]/);
});

// The profiles column goes through the real loader, so the example data is copied and edited.
function loadWithProfiles(first: string, second: string) {
  const dir = mkdtempSync(join(tmpdir(), "mlseo-profiles-"));
  cpSync("examples/northbound", dir, { recursive: true });
  const table = parseCsv(readFileSync(join(dir, "locations.csv"), "utf8"));
  const rows = table.rows.map((row) => ({ ...row.values }));
  rows[0]!.profiles = first;
  rows[1]!.profiles = second;
  writeFileSync(join(dir, "locations.csv"), toCsv(table.headers, rows));
  return loadDataset(dir);
}

test("profiles: query strings tell places apart, separators are forgiving, duplicates are caught", () => {
  assert.equal(profileKey("https://Maps.Apple.com/place?auid=111"), "https://maps.apple.com/place?auid=111");
  assert.notEqual(profileKey("https://maps.apple.com/place?auid=111"), profileKey("https://maps.apple.com/place?auid=222"));
  assert.equal(profileKey("https://www.yelp.com/biz/a/#reviews"), profileKey("https://www.yelp.com/biz/a"));
  assert.notEqual(profileKey("https://www.yelp.com/biz/A"), profileKey("https://www.yelp.com/biz/a"));

  const apple = loadWithProfiles("https://maps.apple.com/place?auid=111", "https://maps.apple.com/place?auid=222");
  assert.ok(!apple.findings.some((f) => f.code === "data/duplicate-profile"));

  const commas = loadWithProfiles("https://www.yelp.com/biz/a, https://www.facebook.com/a;https://www.yelp.com/biz/a/", "https://www.yelp.com/biz/a");
  assert.deepEqual(commas.dataset.locations[0]!.profiles, ["https://www.yelp.com/biz/a", "https://www.facebook.com/a"]);
  assert.ok(commas.findings.some((f) => f.code === "data/duplicate-profile"));

  const bad = loadWithProfiles("yelp.com/biz/a", "");
  assert.ok(bad.findings.some((f) => f.code === "data/bad-link" && /profiles/.test(f.message)));
});
