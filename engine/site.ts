// One call that runs the whole pre-build pipeline: load, check, plan, link.
// The command-line tool and the Astro pages both start here, so they always agree.

import config from "../mlseo.config";
import { parseContentSignal } from "./aiCrawlers";
import type { Config } from "./config";
import { buildGraph, type LinkContext } from "./links";
import { loadDataset, resolveDataDir } from "./load";
import { buildPlan } from "./plan";
import { isIsoDate } from "./text";
import type { Dataset, Finding, LinkEdge, PageLinkStats, PlannedPage, Redirect, SkippedPage } from "./types";

export interface Site extends LinkContext {
  skipped: SkippedPage[];
  redirects: Redirect[];
  findings: Finding[];
  edges: LinkEdge[];
  linkStats: PageLinkStats[];
}

/** The calendar date at `now` in a time zone, as YYYY-MM-DD. An empty zone means the computer's own. */
export function dateInZone(now: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...(timeZone ? { timeZone } : {}) }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** The date checks are run against: MLSEO_TODAY, then the demo's frozen date, then today in the site's time zone. */
export function resolveToday(dataset: Dataset, env: NodeJS.ProcessEnv = process.env, timeZone = "", now = new Date()): string {
  const forced = env.MLSEO_TODAY;
  if (forced && isIsoDate(forced)) return forced;
  return dataset.frozenDate ?? dateInZone(now, timeZone);
}

/** Problems with mlseo.config.ts itself. */
export function configFindings(cfg: Config): Finding[] {
  const findings: Finding[] = [];
  if (!/^https?:\/\/[^\s/?#]+$/.test(cfg.site.baseUrl)) {
    findings.push({
      code: "config/bad-base-url",
      severity: "error",
      where: "mlseo.config.ts or SITE_URL",
      message: `The site address is "${cfg.site.baseUrl}". It must look like https://www.example.com, with no path.`,
      fix: "Set site.baseUrl in mlseo.config.ts, or SITE_URL in the environment or in .env.",
    });
  }
  if (cfg.site.timeZone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: cfg.site.timeZone });
    } catch {
      findings.push({ code: "config/bad-time-zone", severity: "error", where: "mlseo.config.ts", message: `"${cfg.site.timeZone}" is not a time zone name.`, fix: 'Use an IANA name such as "America/Toronto".' });
    }
  }
  if (cfg.ai.contentSignal) {
    const { signals, problems } = parseContentSignal(cfg.ai.contentSignal);
    if (problems.length > 0) {
      findings.push({ code: "config/bad-content-signal", severity: "error", where: "mlseo.config.ts", message: `ai.contentSignal: ${problems.join("; ")}.`, fix: 'Use the form "search=yes, ai-input=yes, ai-train=no".' });
    } else if (cfg.ai.training === "disallow" && signals["ai-train"] === "yes") {
      findings.push({ code: "config/bad-content-signal", severity: "warning", where: "mlseo.config.ts", message: "ai.training is \"disallow\" but ai.contentSignal says ai-train=yes. robots.txt would say both.", fix: "Make the two agree." });
    }
  }
  return findings;
}

/** Build the site model from an already loaded dataset. Used by tests. */
export function assemble(dataset: Dataset, cfg: Config, today: string, loadFindings: Finding[] = []): Site {
  const plan = buildPlan(dataset, cfg, today);
  const ctx: LinkContext = {
    config: cfg,
    dataset,
    today,
    pages: plan.pages,
    pageById: new Map(plan.pages.map((p) => [p.id, p])),
  };
  const graph = buildGraph(ctx);
  return {
    ...ctx,
    skipped: plan.skipped,
    redirects: plan.redirects,
    findings: [...configFindings(cfg), ...loadFindings, ...plan.findings, ...graph.findings],
    edges: graph.edges,
    linkStats: graph.stats,
  };
}

let cached: Site | undefined;

export function loadSite(options: { fresh?: boolean; root?: string } = {}): Site {
  if (cached && !options.fresh) return cached;
  const dir = resolveDataDir(config, options.root);
  const { dataset, findings } = loadDataset(dir);
  const zoneIsValid = configFindings(config).every((f) => f.code !== "config/bad-time-zone");
  cached = assemble(dataset, config, resolveToday(dataset, process.env, zoneIsValid ? config.site.timeZone : ""), findings);
  return cached;
}

export function errorCount(findings: Finding[]): number {
  return findings.filter((f) => f.severity === "error").length;
}
