// One call that runs the whole pre-build pipeline: load, check, plan, link.
// The command-line tool and the Astro pages both start here, so they always agree.

import config from "../mlseo.config";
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

/** The date checks are run against: MLSEO_TODAY, then the demo's frozen date, then the real date. */
export function resolveToday(dataset: Dataset, env: NodeJS.ProcessEnv = process.env): string {
  const forced = env.MLSEO_TODAY;
  if (forced && isIsoDate(forced)) return forced;
  return dataset.frozenDate ?? new Date().toISOString().slice(0, 10);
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
    findings: [...loadFindings, ...plan.findings, ...graph.findings],
    edges: graph.edges,
    linkStats: graph.stats,
  };
}

let cached: Site | undefined;

export function loadSite(options: { fresh?: boolean; root?: string } = {}): Site {
  if (cached && !options.fresh) return cached;
  const dir = resolveDataDir(config, options.root);
  const { dataset, findings } = loadDataset(dir);
  cached = assemble(dataset, config, resolveToday(dataset), findings);
  return cached;
}

export function errorCount(findings: Finding[]): number {
  return findings.filter((f) => f.severity === "error").length;
}
