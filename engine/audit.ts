// Audit of the built site. The checks before the build look at the data; these look at
// the HTML that will actually be served, and compare it with the plan.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { parse } from "node-html-parser";
import { displayPhone } from "./load";
import type { Site } from "./site";
import type { Finding } from "./types";

export interface BuiltPage {
  path: string;
  html: string;
}

/** Every index.html under the build folder, keyed by its URL path. */
export function readBuild(distDir: string): BuiltPage[] {
  const pages: BuiltPage[] = [];
  const walk = (dir: string, urlPath: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, `${urlPath}${name}/`);
      else if (name === "index.html") pages.push({ path: urlPath, html: readFileSync(full, "utf8") });
    }
  };
  if (existsSync(distDir)) walk(distDir, "/");
  return pages;
}

const squash = (value: string) => value.replace(/\s+/g, " ").trim();
const lower = (value: string) => squash(value).toLowerCase();

/** Collect every node of the JSON-LD on a page, flattening @graph and nested objects. */
export function schemaNodes(value: unknown, out: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) for (const item of value) schemaNodes(item, out);
  else if (value && typeof value === "object") {
    const node = value as Record<string, unknown>;
    if (typeof node["@type"] === "string") out.push(node);
    for (const child of Object.values(node)) schemaNodes(child, out);
  }
  return out;
}

export interface AuditResult {
  findings: Finding[];
  pagesChecked: number;
  linksChecked: number;
}

/**
 * Check the built pages against the plan.
 * `sitemapXml` is the content of the built sitemap files, concatenated.
 */
export function auditBuild(site: Site, built: BuiltPage[], sitemapXml: string): AuditResult {
  const findings: Finding[] = [];
  const add = (code: string, where: string, message: string, fix?: string, severity: Finding["severity"] = "error") =>
    findings.push({ code, severity, where, message, ...(fix ? { fix } : {}) });
  const base = site.config.site.baseUrl;
  const builtByPath = new Map(built.map((b) => [b.path, b]));
  const plannedPaths = new Set(site.pages.map((p) => p.path));
  const linked = new Map<string, Set<string>>();
  let linksChecked = 0;

  for (const page of site.pages) {
    const file = builtByPath.get(page.path);
    if (!file) {
      add("built/missing-page", page.path, "The plan includes this page but the build did not produce it.");
      continue;
    }
    const root = parse(file.html);
    const main = root.querySelector("main") ?? root;
    const visible = lower(main.text);

    const h1 = root.querySelectorAll("h1");
    if (h1.length !== 1) add("built/h1-count", page.path, `The page has ${h1.length} h1 headings; it should have exactly one.`);
    else if (squash(h1[0]!.text) !== page.h1) add("built/h1-mismatch", page.path, `The h1 is "${squash(h1[0]!.text)}" but the plan says "${page.h1}".`);

    const title = squash(root.querySelector("title")?.text ?? "");
    if (title !== page.title) add("built/title-mismatch", page.path, `The title is "${title}" but the plan says "${page.title}".`);

    const description = root.querySelector('meta[name="description"]')?.getAttribute("content") ?? "";
    if (squash(description) !== page.description) add("built/description-mismatch", page.path, "The meta description differs from the plan.");

    const canonical = root.querySelector('link[rel="canonical"]')?.getAttribute("href");
    if (canonical !== `${base}${page.path}`) add("built/canonical", page.path, `The canonical is "${canonical ?? "missing"}"; expected "${base}${page.path}".`);

    const robots = root.querySelector('meta[name="robots"]')?.getAttribute("content") ?? "";
    const noindex = /noindex/i.test(robots);
    if (page.index && noindex) add("built/robots", page.path, "The page should be indexable but carries noindex.");
    if (!page.index && !noindex) add("built/robots", page.path, "The page is held in the plan but the built page has no noindex.", "A held page must never be indexable.");

    // Structured data: must parse, and what it states must also be readable on the page.
    const nodes: Record<string, unknown>[] = [];
    for (const script of root.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        schemaNodes(JSON.parse(script.text), nodes);
      } catch {
        add("built/schema-invalid", page.path, "A JSON-LD block is not valid JSON.");
      }
    }
    if (nodes.length === 0) add("built/schema-missing", page.path, "The page has no structured data.");
    const location = page.family === "location" ? site.dataset.locations.find((l) => l.id === page.locationId) : undefined;
    if (location) {
      const business = nodes.find((n) => n["@type"] === site.dataset.brand.schemaType && typeof n.address === "object");
      if (!business) {
        add("built/schema-missing", page.path, `No ${site.dataset.brand.schemaType} node with an address was found.`);
      } else {
        const address = business.address as Record<string, unknown>;
        const mustBeVisible: [string, string][] = [
          ["name", String(business.name ?? "")],
          ["street address", location.street],
          ["city", String(address.addressLocality ?? "")],
          ["postal code", String(address.postalCode ?? "")],
          ["phone", displayPhone(String(business.telephone ?? ""))],
        ];
        for (const [label, value] of mustBeVisible) {
          if (value && !visible.includes(lower(value))) {
            add("built/schema-not-visible", page.path, `The structured data states the ${label} "${value}", but that text is not on the page.`, "Structured data may only repeat what a visitor can read.");
          }
        }
        if (location.status !== "open" && "openingHoursSpecification" in business) {
          add("built/schema-hours", page.path, "Opening hours are marked up for a location that is not open.");
        }
      }
    }
    const faq = nodes.find((n) => n["@type"] === "FAQPage");
    if (faq) {
      for (const question of schemaNodes(faq.mainEntity)) {
        if (question["@type"] !== "Question") continue;
        if (!visible.includes(lower(String(question.name ?? "")))) {
          add("built/schema-not-visible", page.path, `The FAQ markup includes "${String(question.name)}", which is not visible on the page.`);
        }
      }
    }

    // Internal links: every one must lead to a built page.
    const contentAnchors = new Set(main.querySelectorAll("a[href]"));
    for (const anchor of root.querySelectorAll("a[href]")) {
      const href = anchor.getAttribute("href") ?? "";
      if (!href.startsWith("/") || href.startsWith("//")) continue;
      linksChecked++;
      const target = href.split(/[?#]/)[0]!;
      if (!builtByPath.has(target)) {
        add("built/broken-link", page.path, `Links to ${target}, which was not built.`);
        continue;
      }
      if (target !== page.path && contentAnchors.has(anchor)) {
        linked.set(target, (linked.get(target) ?? new Set()).add(page.path));
      }
    }
  }

  // Planned content links must really be on the page.
  const pathById = new Map(site.pages.map((p) => [p.id, p.path]));
  for (const edge of site.edges) {
    if (edge.kind === "nav") continue;
    const from = pathById.get(edge.from)!;
    const to = pathById.get(edge.to)!;
    if (builtByPath.has(from) && builtByPath.has(to) && !linked.get(to)?.has(from)) {
      add("built/planned-link-missing", from, `The plan has a ${edge.kind} link to ${to}, but the built page does not contain it.`, "A template has drifted from engine/links.ts.");
    }
  }

  for (const file of built) {
    if (!plannedPaths.has(file.path) && file.path !== "/404/") {
      add("built/unplanned-page", file.path, "This page was built but is not in the plan, so no check covered it.", undefined, "warning");
    }
  }

  // Sitemap: exactly the indexable pages.
  const inSitemap = new Set([...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]!).filter((u) => !u.endsWith(".xml")));
  for (const page of site.pages) {
    const url = `${base}${page.path}`;
    if (page.index && !inSitemap.has(url)) add("built/sitemap", page.path, "This indexable page is missing from the sitemap.");
    if (!page.index && inSitemap.has(url)) add("built/sitemap", page.path, "This held page is listed in the sitemap.");
  }
  for (const url of inSitemap) {
    if (!site.pages.some((p) => `${base}${p.path}` === url)) add("built/sitemap", url, "The sitemap lists a URL that is not in the plan.");
  }

  return { findings, pagesChecked: site.pages.length, linksChecked };
}
