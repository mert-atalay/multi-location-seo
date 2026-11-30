// Which AI crawlers a robots.txt lets in.
//
// The crawlers do three different jobs, and blocking one is not the same as blocking another:
//
//   search    builds the index an assistant searches. Block it and your pages cannot be
//             found or cited by that assistant's search.
//   user      fetches one page because a person asked the assistant about it. OpenAI and
//             Perplexity say theirs may not follow robots.txt, since a person started it.
//   training  collects text to train models. Blocking it is a business choice and does
//             not remove you from AI search.
//
// Every name below was checked against its operator's own documentation in November 2026.
// Names change, so check those pages again before relying on the list for a decision.

import type { Finding } from "./types";

export type CrawlerUse = "search" | "user" | "training";

export interface AiCrawler {
  /** The name to use in robots.txt. */
  token: string;
  operator: string;
  use: CrawlerUse;
  product: string;
}

export const AI_CRAWLERS: AiCrawler[] = [
  { token: "OAI-SearchBot", operator: "OpenAI", use: "search", product: "ChatGPT search" },
  { token: "ChatGPT-User", operator: "OpenAI", use: "user", product: "ChatGPT" },
  { token: "GPTBot", operator: "OpenAI", use: "training", product: "OpenAI models" },
  { token: "Claude-SearchBot", operator: "Anthropic", use: "search", product: "Claude search" },
  { token: "Claude-User", operator: "Anthropic", use: "user", product: "Claude" },
  { token: "ClaudeBot", operator: "Anthropic", use: "training", product: "Anthropic models" },
  { token: "PerplexityBot", operator: "Perplexity", use: "search", product: "Perplexity" },
  { token: "Perplexity-User", operator: "Perplexity", use: "user", product: "Perplexity" },
  { token: "Googlebot", operator: "Google", use: "search", product: "Google Search, AI Overviews and AI Mode" },
  { token: "Bingbot", operator: "Microsoft", use: "search", product: "Bing and Copilot" },
  { token: "Applebot", operator: "Apple", use: "search", product: "Siri and Spotlight" },
  { token: "meta-webindexer", operator: "Meta", use: "search", product: "Meta AI search" },
  { token: "DuckAssistBot", operator: "DuckDuckGo", use: "user", product: "DuckAssist" },
  // Amazon uses one crawler both to answer questions in its products and, it says, possibly for
  // training. It is listed as search so that `training: "disallow"` never removes a site from Alexa.
  { token: "Amazonbot", operator: "Amazon", use: "search", product: "Alexa and Amazon's assistants" },
  // Google-Extended and Applebot-Extended are not crawlers. They are names robots.txt can use
  // to opt out of training while Googlebot and Applebot keep crawling for search.
  { token: "Google-Extended", operator: "Google", use: "training", product: "Gemini models" },
  { token: "Applebot-Extended", operator: "Apple", use: "training", product: "Apple models" },
  { token: "meta-externalagent", operator: "Meta", use: "training", product: "Meta models" },
  { token: "CCBot", operator: "Common Crawl", use: "training", product: "an open crawl many model makers use" },
];

export const TRAINING_CRAWLERS = AI_CRAWLERS.filter((c) => c.use === "training");

interface Rule {
  allow: boolean;
  path: string;
}

interface Group {
  agents: string[];
  rules: Rule[];
  signals: string[];
}

export interface Robots {
  groups: Group[];
  sitemaps: string[];
}

/** Read a robots.txt the way RFC 9309 describes: groups of user-agent lines followed by their rules. */
export function parseRobots(text: string): Robots {
  const groups: Group[] = [];
  const sitemaps: string[] = [];
  let current: Group | null = null;
  let collectingAgents = false;
  for (const raw of text.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, "").trim();
    // "Disallow /" with the colon left out is common enough that Google reads it, so this does too.
    const parts = /^([A-Za-z][A-Za-z -]*?)\s*:\s*(.*)$/.exec(line) ?? /^(user-agent|user agent|allow|disallow)\s+(\S.*)$/i.exec(line);
    if (!parts) continue;
    const key = parts[1]!.trim().toLowerCase().replace(/\s+/g, "-");
    const value = parts[2]!.trim();
    if (key === "user-agent") {
      if (!current || !collectingAgents) {
        current = { agents: [], rules: [], signals: [] };
        groups.push(current);
      }
      // "GPTBot/1.0" and "GPTBot*" both mean GPTBot.
      current.agents.push(value.toLowerCase().replace(/\/.*$/, "").replace(/(?<=.)\*+$/, "").trim());
      collectingAgents = true;
      continue;
    }
    if (key === "sitemap") {
      sitemaps.push(value);
      continue;
    }
    // Only a rule ends the list of user-agents. A Crawl-delay or unknown line between two of them does not.
    if (key !== "allow" && key !== "disallow" && key !== "content-signal") continue;
    collectingAgents = false;
    if (!current) continue;
    if (key === "allow" || key === "disallow") {
      // An empty Disallow means nothing is disallowed.
      if (value !== "") current.rules.push({ allow: key === "allow", path: value });
    } else if (key === "content-signal") {
      current.signals.push(value);
    }
  }
  return { groups, sitemaps };
}

/** "%C3%A9", "%c3%a9" and "é" are the same character in a path. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value.replace(/%2f/gi, "%252F"));
  } catch {
    return value;
  }
}

function matches(rawPattern: string, rawPath: string): boolean {
  const pattern = decoded(rawPattern);
  const path = decoded(rawPath);
  const anchored = pattern.endsWith("$");
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const source = body.split("*").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path);
}

export interface Access {
  allowed: boolean;
  /** "own" when the file names this crawler, "all" when only the * group applies, "none" when no group does. */
  via: "own" | "all" | "none";
}

/** Whether a crawler may fetch a path. The longest matching rule wins, and Allow wins a tie. */
export function access(robots: Robots, token: string, path: string): Access {
  const name = token.toLowerCase();
  let groups = robots.groups.filter((g) => g.agents.includes(name));
  let via: Access["via"] = "own";
  if (groups.length === 0) {
    groups = robots.groups.filter((g) => g.agents.includes("*"));
    via = groups.length > 0 ? "all" : "none";
  }
  let best: Rule | null = null;
  for (const rule of groups.flatMap((g) => g.rules)) {
    if (!matches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return { allowed: best ? best.allow : true, via };
}

/**
 * Content Signals (contentsignals.org) state what the content may be used for once it has
 * been fetched. They are a declaration, not an access control.
 */
export const CONTENT_SIGNAL_KEYS = ["search", "ai-input", "ai-train"];

export function parseContentSignal(value: string): { signals: Record<string, string>; problems: string[] } {
  const signals: Record<string, string> = {};
  const problems: string[] = [];
  for (const part of value.split(",").map((p) => p.trim()).filter(Boolean)) {
    const [key = "", setting = ""] = part.split("=").map((p) => p.trim().toLowerCase());
    if (!CONTENT_SIGNAL_KEYS.includes(key)) problems.push(`"${key}" is not a known signal (known: ${CONTENT_SIGNAL_KEYS.join(", ")})`);
    else if (setting !== "yes" && setting !== "no") problems.push(`"${key}" must be yes or no, not "${setting}"`);
    else signals[key] = setting;
  }
  return { signals, problems };
}

const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/** What a robots.txt means for AI search, for the given page paths. `robotsText` is null when the file is missing. */
export function robotsFindings(robotsText: string | null, paths: string[], where: string): Finding[] {
  const findings: Finding[] = [];
  if (robotsText === null) {
    findings.push({ code: "ai/no-robots", severity: "info", where, message: "There is no robots.txt, so every crawler is allowed." });
    return findings;
  }
  const robots = parseRobots(robotsText);
  const blockedTraining: string[] = [];
  for (const crawler of AI_CRAWLERS) {
    const blocked = paths.filter((path) => !access(robots, crawler.token, path).allowed);
    if (blocked.length === 0) continue;
    if (crawler.use === "training") {
      blockedTraining.push(crawler.token);
      continue;
    }
    const scope = blocked.length === paths.length ? "the location pages" : `${blocked.length} of ${paths.length} location pages, for example ${blocked[0]}`;
    findings.push({
      code: "ai/crawler-blocked",
      severity: "warning",
      where,
      message: `robots.txt blocks ${crawler.token} (${crawler.operator}) from ${scope}. ${crawler.product} cannot ${crawler.use === "search" ? "find or cite" : "open"} them.`,
      fix: `Remove the rule, or add a group for ${crawler.token} that allows these pages. If the block is deliberate, nothing needs to change.`,
    });
  }
  if (blockedTraining.length > 0) {
    findings.push({
      code: "ai/training-blocked",
      severity: "info",
      where,
      message: `robots.txt blocks these model-training crawlers: ${list(blockedTraining)}. That is a choice about training data and does not remove the pages from AI search.`,
    });
  }
  const signals = robots.groups.flatMap((g) => g.signals);
  for (const signal of signals) {
    const { problems } = parseContentSignal(signal);
    if (problems.length > 0) findings.push({ code: "ai/content-signal", severity: "warning", where, message: `Content-Signal "${signal}": ${problems.join("; ")}.` });
    else findings.push({ code: "ai/content-signal", severity: "info", where, message: `Content-Signal declares: ${signal}.` });
  }
  return findings;
}

/** The robots.txt this kit writes. */
export function buildRobotsTxt(options: { sitemapUrl: string; training: "allow" | "disallow"; contentSignal: string }): string {
  const lines = ["User-agent: *"];
  if (options.contentSignal) lines.push(`Content-Signal: ${options.contentSignal}`);
  lines.push("Allow: /", "");
  if (options.training === "disallow") {
    lines.push("# Crawlers that collect text to train models. Search and assistant crawlers are not listed,");
    lines.push("# so the pages can still be found and cited in AI search.");
    for (const crawler of TRAINING_CRAWLERS) lines.push(`User-agent: ${crawler.token}`);
    lines.push("Disallow: /", "");
  }
  lines.push(`Sitemap: ${options.sitemapUrl}`, "");
  return lines.join("\n");
}
