import assert from "node:assert/strict";
import { test } from "node:test";
import { geminiEngine, openAiEngine, perplexityEngine } from "../engine/adapters/answerEngines";
import type { Fetch } from "../engine/adapters/searchConsole";
import { findEntities } from "../engine/adapters/wikidata";
import { AI_CRAWLERS, access, buildRobotsTxt, parseContentSignal, parseRobots, robotsFindings } from "../engine/aiCrawlers";
import { auditMarkdown, hasMarkdown, llmsFullTxt, locationAnswer, locationMarkdown, markdownFiles, markdownPath } from "../engine/answer";
import { answersMarkdown, askAbout, evaluateAnswer, historyUpdate, namesLocation, promptsFor, share, sourceHost, syntheticEngine, topSources } from "../engine/answers";
import { pageSchema } from "../engine/jsonld";
import { auditLivePage, auditLiveSite } from "../engine/live";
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
  assert.equal(answer, "Testco Harbour is a bike shop at 12 Quay Road, Portside, BC " + a.postalCode + ", in the Old Harbour area. It is open Monday to Friday 9 am to 6 pm. Services at this location include bike repairs and MRI scans. The phone number is (604) 555-0111.");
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
  const findings = auditLiveSite("https://www.example.com", ["https://www.example.com/stores/harbour/"], "User-agent: PerplexityBot\nDisallow: /stores/\n", null);
  assert.deepEqual(findings.map((f) => f.code), ["ai/crawler-blocked", "ai/no-llms-txt"]);
  assert.deepEqual(auditLiveSite("https://www.example.com", ["https://www.example.com/stores/harbour/"], "User-agent: *\nAllow: /\n", "# Brand\n"), []);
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
  assert.equal(namesLocation("Try the shop at 12 Quay Road.", "Testco", a), true);
  assert.equal(namesLocation("Call 604-555-0111 to book.", "Testco", a), true);
  assert.equal(namesLocation("**Testco – Harbour** is well reviewed.", "Testco", a), true);
  assert.equal(namesLocation("Testco Hillside is popular. Separately, the harbour is nice for a walk along the long waterfront promenade past the old customs house.", "Testco", a), false);
  assert.equal(namesLocation("The harbour has many shops.", "Testco", a), false);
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
  const results = await askAbout(s, [engine], a, [a, b], "https://testco.example/locations/harbour/", ["q1", "q2"], 2);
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
  const report = answersMarkdown(await askAbout(s, [engine], a, [a, b], "https://testco.example/locations/harbour/", ["q"], 1), { brand: "Testco", date: "2026-11-28", synthetic: true, runs: 1 });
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
