// The AI answer check: ask an assistant what a customer would ask, near each location,
// and record whether the location was named and which websites the answer leaned on.
//
// It is the rank grid's counterpart for AI search. A grid tells you where a location shows
// in Maps; this tells you whether an assistant recommends it at all, whether it recommends
// a sister location instead, and which sources it read to decide.
//
// Answers change from one run to the next, so the result is a sample, not a ranking. Ask
// each question several times (`answers.runs`) before reading much into a share.

import { displayName } from "./jsonld";
import type { LinkContext } from "./links";
import { phoneForms } from "./load";
import { ids } from "./plan";
import { absolute } from "./jsonld";
import { servicesAt } from "./links";
import { fill } from "./text";
import type { Location } from "./types";

export interface AnswerSource {
  url: string;
  title?: string;
}

export interface EngineAnswer {
  text: string;
  sources: AnswerSource[];
}

export interface AnswerEngine {
  id: string;
  label: string;
  /** Ask one question as someone near the location. */
  ask(prompt: string, near: Location): Promise<EngineAnswer>;
}

/** The questions for one location. A question that needs a service is dropped when the location offers none. */
export function promptsFor(ctx: LinkContext, location: Location, templates: string[]): string[] {
  const service = servicesAt(ctx, location.id)[0]?.service.name.toLowerCase();
  const area = location.neighbourhood && location.neighbourhood !== location.city ? `${location.neighbourhood}, ${location.city}` : `${location.city}, ${location.region}`;
  const out: string[] = [];
  for (const template of templates) {
    if (template.includes("{service}") && !service) continue;
    out.push(fill(template, { category: ctx.dataset.brand.category, service: service ?? "", area, city: location.city, region: location.regionName }));
  }
  return [...new Set(out)];
}

const loose = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const digits = (value: string) => value.replace(/\D/g, "");

/** True when the text names this location: its street or phone, or the brand with the location's name close by. */
export function namesLocation(text: string, brandName: string, location: Location): boolean {
  const plain = ` ${loose(text)} `;
  if (plain.includes(` ${loose(location.street)} `)) return true;
  const textDigits = digits(text);
  if (phoneForms(location.phone).some((form) => form.length >= 10 && textDigits.includes(form))) return true;
  const brand = loose(brandName);
  const name = loose(location.name);
  let from = plain.indexOf(` ${brand} `);
  while (from >= 0) {
    // Close by: "Testco Harbour", "Testco (Harbour location)", "the Harbour branch of Testco".
    const window = plain.slice(Math.max(0, from - 30), from + brand.length + 32);
    if (window.includes(` ${name} `)) return true;
    from = plain.indexOf(` ${brand} `, from + 1);
  }
  return false;
}

/**
 * The website a source belongs to. Gemini returns a redirect address with the real
 * domain in the title, so a title that looks like a domain wins over a redirect host.
 */
export function sourceHost(source: AnswerSource): string {
  let host = "";
  try {
    host = new URL(source.url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    host = "";
  }
  const title = (source.title ?? "").trim().toLowerCase().replace(/^www\./, "");
  if ((host === "" || host.endsWith("vertexaisearch.cloud.google.com")) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(title)) return title;
  return host;
}

export type Mention = "location" | "sister" | "brand" | "none";

export interface AnswerResult {
  locationId: string;
  locationName: string;
  engine: string;
  prompt: string;
  run: number;
  /** "location": this one was named. "sister": only another of the brand's locations was. "brand": the brand, with no location. */
  mention: Mention;
  sisters: string[];
  /** The answer used a page from your own website. */
  ownSiteCited: boolean;
  /** The answer used this location's own page. */
  ownPageCited: boolean;
  hosts: string[];
  excerpt: string;
}

function ownHosts(ctx: LinkContext): string[] {
  const hosts = [ctx.config.site.baseUrl, ctx.config.live.locationUrl.replace(/\{[^}]+\}/g, "x")]
    .map((url) => {
      try {
        return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
      } catch {
        return "";
      }
    })
    .filter(Boolean);
  return [...new Set(hosts)];
}

const samePage = (a: string, b: string) => a.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase() === b.split(/[?#]/)[0]!.replace(/\/+$/, "").toLowerCase();

/** Read one answer against the data. `pageUrl` is where this location's page is. */
export function evaluateAnswer(ctx: LinkContext, location: Location, others: Location[], pageUrl: string, answer: EngineAnswer): Pick<AnswerResult, "mention" | "sisters" | "ownSiteCited" | "ownPageCited" | "hosts" | "excerpt"> {
  const brand = ctx.dataset.brand.name;
  const named = namesLocation(answer.text, brand, location);
  const sisters = others.filter((other) => other.id !== location.id && namesLocation(answer.text, brand, other)).map((other) => other.id);
  const brandNamed = ` ${loose(answer.text)} `.includes(` ${loose(brand)} `);
  const hosts = [...new Set(answer.sources.map(sourceHost).filter(Boolean))];
  const own = ownHosts(ctx);
  return {
    mention: named ? "location" : sisters.length > 0 ? "sister" : brandNamed ? "brand" : "none",
    sisters,
    ownSiteCited: hosts.some((host) => own.some((mine) => host === mine || host.endsWith(`.${mine}`))),
    ownPageCited: answer.sources.some((source) => samePage(source.url, pageUrl)),
    hosts,
    excerpt: answer.text.replace(/\s+/g, " ").trim().slice(0, 240),
  };
}

/** Ask every question of every engine for one location. */
export async function askAbout(
  ctx: LinkContext,
  engines: AnswerEngine[],
  location: Location,
  others: Location[],
  pageUrl: string,
  prompts: string[],
  runs: number,
  onAnswer: () => void = () => {},
): Promise<AnswerResult[]> {
  const results: AnswerResult[] = [];
  for (const engine of engines) {
    for (const prompt of prompts) {
      for (let run = 1; run <= runs; run++) {
        const answer = await engine.ask(prompt, location);
        results.push({ locationId: location.id, locationName: location.name, engine: engine.label, prompt, run, ...evaluateAnswer(ctx, location, others, pageUrl, answer) });
        onAnswer();
      }
    }
  }
  return results;
}

export interface Share {
  answers: number;
  named: number;
  sister: number;
  ownSite: number;
}

export function share(results: AnswerResult[]): Share {
  return {
    answers: results.length,
    named: results.filter((r) => r.mention === "location").length,
    sister: results.filter((r) => r.mention === "sister").length,
    ownSite: results.filter((r) => r.ownSiteCited).length,
  };
}

/** Websites the answers used, most used first, with how many answers used each. */
export function topSources(results: AnswerResult[], limit = 15): { host: string; answers: number }[] {
  const counts = new Map<string, number>();
  for (const result of results) for (const host of result.hosts) counts.set(host, (counts.get(host) ?? 0) + 1);
  return [...counts.entries()].map(([host, answers]) => ({ host, answers })).sort((a, b) => b.answers - a.answers || a.host.localeCompare(b.host)).slice(0, limit);
}

/** Share of answers naming the location in an earlier run, per engine, as "date" and a fraction. */
export type AnswerHistory = Record<string, { date: string; named: number; answers: number }>;

const percent = (part: number, whole: number) => (whole === 0 ? "" : `${Math.round((part / whole) * 100)}%`);

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
  return map;
}

export function answersMarkdown(results: AnswerResult[], meta: { brand: string; date: string; synthetic: boolean; runs: number }, history: AnswerHistory = {}): string {
  const lines = ["# AI answer check", ""];
  if (meta.synthetic) lines.push("**These answers are synthetic example data.** They show what the report looks like. Remove `--demo` and add a key to ask real assistants.", "");
  const all = share(results);
  lines.push(
    `${meta.brand}, ${meta.date}. ${all.answers} answers read. The location asked about was named in ${all.named} (${percent(all.named, all.answers)}), a sister location was named instead in ${all.sister}, and the brand's own website was a source in ${all.ownSite}.`,
    "",
    `Each question was asked ${meta.runs} time${meta.runs === 1 ? "" : "s"}. Assistants answer differently each time, so treat a share as a sample: a location named in 1 of 2 answers is not "50% visible".`,
    "",
    "## By assistant",
    "",
    "| Assistant | Answers | Named the location | Named a sister instead | Used your website | Last run |",
    "| --- | ---: | ---: | ---: | ---: | --- |",
  );
  for (const [engine, group] of groupBy(results, (r) => r.engine)) {
    const s = share(group);
    const before = history[engine];
    const last = before ? `${percent(before.named, before.answers)} on ${before.date}` : "";
    lines.push(`| ${engine} | ${s.answers} | ${s.named} (${percent(s.named, s.answers)}) | ${s.sister} | ${s.ownSite} | ${last} |`);
  }
  lines.push("", "## By location", "", "| Location | Answers | Named | Sister named instead | Own page used |", "| --- | ---: | ---: | ---: | ---: |");
  for (const group of groupBy(results, (r) => r.locationId).values()) {
    const s = share(group);
    lines.push(`| ${group[0]!.locationName} | ${s.answers} | ${s.named} | ${s.sister} | ${group.filter((r) => r.ownPageCited).length} |`);
  }
  const sources = topSources(results);
  lines.push("", "## Where the answers came from", "", "The websites the assistants used most. A location that is missing from the ones customers' assistants read is unlikely to be named.", "");
  if (sources.length === 0) lines.push("No sources were returned.");
  else lines.push("| Website | Answers that used it |", "| --- | ---: |", ...sources.map((s) => `| ${s.host} | ${s.answers} |`));
  const missed = results.filter((r) => r.mention !== "location");
  lines.push("", "## Answers that did not name the location", "");
  if (missed.length === 0) lines.push("None.");
  else {
    lines.push("| Location | Assistant | Question | What happened | Start of the answer |", "| --- | --- | --- | --- | --- |");
    for (const r of missed) {
      const what = r.mention === "sister" ? `Named ${r.sisters.join(", ")} instead` : r.mention === "brand" ? "Named the brand, no location" : "Brand not named";
      lines.push(`| ${r.locationName} | ${r.engine} | ${r.prompt} | ${what} | ${r.excerpt.replace(/\|/g, "/")} |`);
    }
  }
  lines.push("");
  return lines.join("\n");
}

export function historyUpdate(results: AnswerResult[], date: string): AnswerHistory {
  const out: AnswerHistory = {};
  for (const [engine, group] of groupBy(results, (r) => r.engine)) {
    const s = share(group);
    out[engine] = { date, named: s.named, answers: s.answers };
  }
  return out;
}

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return ((h >>> 0) % 10_000) / 10_000;
}

const DEMO_SOURCES = ["city-guide.example", "neighbourhood-forum.example", "reviews.example", "local-news.example"];

/** Made-up answers for the demo and the tests. Nothing here is a real assistant's output. */
export function syntheticEngine(ctx: LinkContext, locations: Location[]): AnswerEngine {
  const brand = ctx.dataset.brand.name;
  return {
    id: "synthetic",
    label: "Synthetic example assistant",
    async ask(prompt, near) {
      const roll = hash(`${near.id}|${prompt}`);
      const sister = locations.find((l) => l.id !== near.id && l.city === near.city);
      const sources: AnswerSource[] = DEMO_SOURCES.filter((_, i) => hash(`${near.id}|${prompt}|${i}`) > 0.45).map((host) => ({ url: `https://${host}/${near.slug}`, title: host }));
      const page = ctx.pageById.get(ids.location(near.id));
      if (roll < 0.5) {
        if (page && roll < 0.3) sources.push({ url: absolute(ctx, page.path) });
        return { text: `A good option is ${displayName(ctx, near)} at ${near.street}. Two other shops nearby are Example Rival One and Example Rival Two.`, sources };
      }
      if (roll < 0.7 && sister) return { text: `People often suggest ${displayName(ctx, sister)}, along with Example Rival One.`, sources };
      if (roll < 0.8) return { text: `${brand} has shops in the area, and Example Rival Two is also well reviewed.`, sources };
      return { text: "Example Rival One and Example Rival Two are the usual recommendations.", sources };
    },
  };
}
