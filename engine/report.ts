// Plain Markdown reports, written to reports/ and readable in a pull request.

import type { Site } from "./site";
import type { Finding, PageFamily, Severity } from "./types";

const ORDER: Severity[] = ["error", "warning", "info"];
const LABEL: Record<Severity, string> = { error: "Errors", warning: "Warnings", info: "Notes" };
const FAMILY_LABEL: Record<PageFamily, string> = {
  home: "Home",
  finder: "Location finder",
  region: "Region hubs",
  city: "City hubs",
  location: "Location pages",
  services: "Services index",
  service: "Service pages",
  "service-location": "Service at location",
};

const cell = (value: string) => value.replace(/\|/g, "\\|").replace(/\n/g, " ");

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "0 errors, 1 warning, 2 notes" */
export function countsText(findings: Finding[]): string {
  const c = countBySeverity(findings);
  return `${plural(c.error, "error")}, ${plural(c.warning, "warning")}, ${plural(c.info, "note")}`;
}

export function countBySeverity(findings: Finding[]): Record<Severity, number> {
  return {
    error: findings.filter((f) => f.severity === "error").length,
    warning: findings.filter((f) => f.severity === "warning").length,
    info: findings.filter((f) => f.severity === "info").length,
  };
}

export function findingsMarkdown(findings: Finding[]): string {
  if (findings.length === 0) return "No findings.\n";
  const lines: string[] = [];
  for (const severity of ORDER) {
    const group = findings.filter((f) => f.severity === severity);
    if (group.length === 0) continue;
    lines.push(`### ${LABEL[severity]} (${group.length})`, "", "| Check | Where | What | Fix |", "| --- | --- | --- | --- |");
    for (const f of group) lines.push(`| \`${f.code}\` | ${cell(f.where)} | ${cell(f.message)} | ${cell(f.fix ?? "")} |`);
    lines.push("");
  }
  return lines.join("\n");
}

export function planMarkdown(site: Site): string {
  const lines: string[] = ["## Page plan", "", "| Family | Built | In the index | Held |", "| --- | ---: | ---: | ---: |"];
  const families = Object.keys(FAMILY_LABEL) as PageFamily[];
  for (const family of families) {
    const pages = site.pages.filter((p) => p.family === family);
    if (pages.length === 0) continue;
    const held = pages.filter((p) => !p.index).length;
    lines.push(`| ${FAMILY_LABEL[family]} | ${pages.length} | ${pages.length - held} | ${held} |`);
  }
  const heldTotal = site.pages.filter((p) => !p.index).length;
  lines.push(`| **Total** | **${site.pages.length}** | **${site.pages.length - heldTotal}** | **${heldTotal}** |`, "");

  const held = site.pages.filter((p) => !p.index);
  if (held.length > 0) {
    lines.push("### Held pages", "", "Built for visitors, marked noindex and left out of the sitemap until the reason is fixed.", "", "| Page | Why |", "| --- | --- |");
    for (const page of held) lines.push(`| ${page.path} | ${cell(page.holdReasons.join("; "))} |`);
    lines.push("");
  }

  if (site.skipped.length > 0) {
    lines.push("### Pages not built", "", "Combinations the data allows but that would have nothing of their own to say.", "", "| Family | Count | Why | Examples |", "| --- | ---: | --- | --- |");
    const groups = new Map<string, { family: PageFamily; reason: string; keys: string[] }>();
    for (const skip of site.skipped) {
      // Reasons that differ only in a number are grouped together.
      const key = `${skip.family}|${skip.reason.replace(/\d+/g, "N")}`;
      const group = groups.get(key) ?? { family: skip.family, reason: skip.reason, keys: [] };
      group.keys.push(skip.key);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const examples = group.keys.slice(0, 3).join(", ") + (group.keys.length > 3 ? ", ..." : "");
      lines.push(`| ${FAMILY_LABEL[group.family]} | ${group.keys.length} | ${cell(group.reason)} | ${cell(examples)} |`);
    }
    lines.push("");
  }

  if (site.redirects.length > 0) {
    lines.push("### Redirects", "", "| From | To | Why |", "| --- | --- | --- |");
    for (const r of site.redirects) lines.push(`| ${r.from} | ${r.to} | ${cell(r.reason)} |`);
    lines.push("");
  }
  return lines.join("\n");
}

export function linksMarkdown(site: Site): string {
  const content = site.edges.filter((e) => e.kind !== "nav");
  const indexable = site.linkStats.filter((s) => site.pageById.get(s.id)?.index);
  const depths = new Map<number, number>();
  for (const stat of indexable) depths.set(stat.depth, (depths.get(stat.depth) ?? 0) + 1);
  const lines = [
    "## Internal links",
    "",
    `${content.length} links in page content across ${site.pages.length} pages, not counting the header and footer.`,
    "",
    "| Clicks from home | Indexable pages |",
    "| ---: | ---: |",
    ...[...depths.entries()].sort((a, b) => a[0] - b[0]).map(([depth, count]) => `| ${depth === -1 ? "unreachable" : depth} | ${count} |`),
    "",
    "Pages with the fewest content links pointing at them:",
    "",
    "| Page | Links in | Links out | Clicks from home |",
    "| --- | ---: | ---: | ---: |",
    ...[...indexable]
      .filter((s) => s.id !== "home")
      .sort((a, b) => a.inbound - b.inbound || a.path.localeCompare(b.path))
      .slice(0, 8)
      .map((s) => `| ${s.path} | ${s.inbound} | ${s.outbound} | ${s.depth} |`),
    "",
  ];
  return lines.join("\n");
}

export function checkReport(site: Site): string {
  const counts = countBySeverity(site.findings);
  const live = site.dataset.locations.filter((l) => l.status !== "closed").length;
  return [
    `# Pre-build check: ${site.dataset.brand.name}`,
    "",
    `Checked on ${site.today}. ${live} live locations, ${site.dataset.services.length} services, ${site.pages.length} pages planned.`,
    "",
    `**${countsText(site.findings)}.** ${counts.error > 0 ? "The build is blocked until the errors are fixed." : "The build can go ahead."}`,
    "",
    "## Findings",
    "",
    findingsMarkdown(site.findings),
    planMarkdown(site),
    linksMarkdown(site),
  ].join("\n");
}

export function auditReport(site: Site, findings: Finding[], pagesChecked: number, linksChecked: number): string {
  const counts = countBySeverity(findings);
  return [
    `# Build audit: ${site.dataset.brand.name}`,
    "",
    `${pagesChecked} built pages and ${linksChecked} internal links checked against the plan.`,
    "",
    `**${plural(counts.error, "error")}, ${plural(counts.warning, "warning")}.**`,
    "",
    "Checked on every page: one h1 that matches the plan, title, meta description, canonical, robots tag, valid structured data, structured data that repeats only visible text, no broken internal links, every planned link present, and a sitemap that lists exactly the indexable pages.",
    "",
    "## Findings",
    "",
    findingsMarkdown(findings),
  ].join("\n");
}

/** A short, coloured summary for the terminal. */
export function consoleSummary(findings: Finding[], limit = 40): string {
  const colour = { error: "\x1b[31m", warning: "\x1b[33m", info: "\x1b[36m" } as const;
  const reset = "\x1b[0m";
  const lines: string[] = [];
  for (const severity of ORDER) {
    for (const f of findings.filter((x) => x.severity === severity).slice(0, limit)) {
      lines.push(`${colour[severity]}${severity.padEnd(7)}${reset} ${f.code}  ${f.where}\n        ${f.message}${f.fix ? `\n        Fix: ${f.fix}` : ""}`);
    }
  }
  return lines.join("\n");
}
