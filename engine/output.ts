// Files search engines and hosts read: sitemap, robots.txt, llms.txt and redirects.

import { buildRobotsTxt } from "./aiCrawlers";
import { hoursSummary } from "./hours";
import { absolute, displayName } from "./jsonld";
import { displayPhone } from "./load";
import { regionGroups, servicePages, type LinkContext } from "./links";
import type { PlannedPage, Redirect } from "./types";

const xml = (value: string) =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

/** Indexable pages only. Held pages are never submitted. */
export function sitemapEntries(ctx: LinkContext): { loc: string; lastmod: string }[] {
  return ctx.pages.filter((p) => p.index).map((p) => ({ loc: absolute(ctx, p.path), lastmod: p.lastmod }));
}

export const SITEMAP_LIMIT = 45_000;

/**
 * One sitemap, or an index plus numbered files when there are more URLs than a single
 * file should hold (the protocol limit is 50,000).
 */
export function sitemapFiles(ctx: LinkContext, limit = SITEMAP_LIMIT): { path: string; body: string }[] {
  const entries = sitemapEntries(ctx);
  const urlset = (chunk: typeof entries) =>
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    chunk.map((e) => `  <url><loc>${xml(e.loc)}</loc><lastmod>${e.lastmod}</lastmod></url>`).join("\n") +
    `\n</urlset>\n`;
  if (entries.length <= limit) return [{ path: "/sitemap.xml", body: urlset(entries) }];
  const files: { path: string; body: string }[] = [];
  for (let i = 0; i * limit < entries.length; i++) {
    files.push({ path: `/sitemap-${i + 1}.xml`, body: urlset(entries.slice(i * limit, (i + 1) * limit)) });
  }
  const index =
    `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    files.map((f) => `  <sitemap><loc>${xml(absolute(ctx, f.path))}</loc></sitemap>`).join("\n") +
    `\n</sitemapindex>\n`;
  return [{ path: "/sitemap.xml", body: index }, ...files];
}

export function robotsTxt(ctx: LinkContext): string {
  return buildRobotsTxt({ sitemapUrl: absolute(ctx, "/sitemap.xml"), training: ctx.config.ai.training, contentSignal: ctx.config.ai.contentSignal });
}

/**
 * llms.txt: a plain-text map of the site for language models, following the proposal
 * at llmstxt.org. It lists the same indexable pages as the sitemap.
 */
export function llmsTxt(ctx: LinkContext): string {
  const { brand } = ctx.dataset;
  const indexable = (page: PlannedPage | undefined): page is PlannedPage => page !== undefined && page.index;
  const lines = [`# ${brand.name}`, "", `> ${brand.description}`, ""];
  const services = servicePages(ctx).filter((s) => indexable(s.page));
  if (services.length > 0) {
    lines.push("## Services", "");
    for (const { service, page } of services) lines.push(`- [${service.name}](${absolute(ctx, page.path)}): ${service.summary}`);
    lines.push("");
  }
  lines.push("## Locations", "");
  for (const group of regionGroups(ctx)) {
    for (const { location, page } of group.locations) {
      if (!indexable(page)) continue;
      const hours = location.status === "open" ? ` ${hoursSummary(location.hours, ctx.config.site.hourFormat)}` : "";
      lines.push(`- [${displayName(ctx, location)}](${absolute(ctx, page.path)}): ${location.street}, ${location.city}, ${location.region} ${location.postalCode}. Phone ${displayPhone(location.phone)}.${hours}`);
    }
  }
  if (ctx.config.ai.markdown) {
    lines.push("", "## Optional", "", `- [Every location in one file](${absolute(ctx, "/llms-full.txt")}): hours, services, directions and questions for each location, as Markdown`);
  }
  return lines.join("\n") + "\n";
}

/** Netlify and Cloudflare Pages `_redirects` format. */
export function redirectsFile(redirects: Redirect[]): string {
  return redirects.map((r) => `${r.from} ${r.to} 301`).join("\n") + (redirects.length > 0 ? "\n" : "");
}

/** The same redirects as a `vercel.json` fragment. */
export function vercelRedirects(redirects: Redirect[]): object[] {
  return redirects.map((r) => ({
    source: r.from.endsWith("*") ? `${r.from.slice(0, -1)}:path*` : r.from,
    destination: r.to,
    permanent: true,
  }));
}
