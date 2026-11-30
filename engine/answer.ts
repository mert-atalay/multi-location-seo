// The answer paragraph and the Markdown copy of a location page.
//
// An assistant answering "is there a bike shop near me that is open on Sunday" quotes or
// paraphrases sentences. An address block and an hours table give it nothing to quote. So
// every location page also states its facts once as plain sentences, written from the
// same record as everything else, and the same text goes into the structured data and
// the Markdown copy.

import { SHOWN_SPECIAL_DAYS, hoursSummary, specialDayText, upcomingSpecialHours, weekTable } from "./hours";
import { absolute, currencyFor, displayName, mapUrl } from "./jsonld";
import { faqsFor, regionGroups, servicePages, servicesAt, type LinkContext } from "./links";
import { displayPhone } from "./load";
import { ids } from "./plan";
import { formatDate } from "./text";
import type { Finding, Location, PlannedPage } from "./types";

/** "a" or "an", by sound: "an MRI clinic", "a used car dealer", "an hourly car park". */
export function article(noun: string): "a" | "an" {
  const first = noun.trim().split(/[\s-]/)[0] ?? "";
  // Initials are read letter by letter: "an HVAC contractor", "a UPS store".
  if (/^[A-Z0-9]{2,}$/.test(first) || /^[A-Z]$/.test(first)) return /^[AEFHILMNORSX]/.test(first) ? "an" : "a";
  const word = first.toLowerCase();
  if (/^(hour|honest|heir|honou?r)/.test(word)) return "an";
  if (/^(uni(?!n|m)|use|usu|uti|eu|ewe|one|once)/.test(word)) return "a";
  return /^[aeiou]/.test(word) ? "an" : "a";
}

const joinList = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

export function fullAddress(location: Location): string {
  return `${location.unit ? `${location.unit}, ` : ""}${location.street}, ${location.city}, ${location.region} ${location.postalCode}`;
}

/** Up to this many services are named in the answer paragraph. */
const NAMED_SERVICES = 5;

/** The location's facts as a few self-contained sentences. Nothing in it is written by hand. */
export function locationAnswer(ctx: LinkContext, location: Location): string {
  const { brand } = ctx.dataset;
  const name = displayName(ctx, location);
  // "The Junction" reads as "in the Junction area"; a neighbourhood that only repeats the city adds nothing.
  const area = (location.neighbourhood ?? "").trim().replace(/^the\s+/i, "");
  const where = area && area.toLowerCase() !== location.city.trim().toLowerCase() ? `, in the ${area} area` : "";
  const sentences = [`${name} is ${article(brand.category)} ${brand.category} at ${fullAddress(location)}${where}.`];
  if (location.status === "open") {
    const hours = hoursSummary(location.hours, ctx.config.site.hourFormat);
    if (hours) sentences.push(hours.replace(/^Open /, "It is open "));
  } else if (location.status === "coming-soon" && location.opensOn) {
    sentences.push(`It opens on ${formatDate(location.opensOn, ctx.config.site.locale)}.`);
  } else if (location.status === "temporarily-closed") {
    sentences.push("It is temporarily closed.");
  }
  // Service names are kept exactly as written: lower-casing would break "A/C repair" or a product name.
  const services = servicesAt(ctx, location.id).map((entry) => entry.service.name);
  if (services.length > 0) {
    const named = services.slice(0, NAMED_SERVICES);
    const rest = services.length - named.length;
    sentences.push(`Services at this location: ${rest > 0 ? `${named.join(", ")} and ${rest} more` : joinList(named)}.`);
  }
  sentences.push(`The phone number is ${displayPhone(location.phone)}.`);
  return sentences.join(" ");
}

/** Where the Markdown copy of a page is served, following the llms.txt proposal: the page URL plus index.html.md. */
export function markdownPath(page: PlannedPage): string {
  return `${page.path}index.html.md`;
}

/** Whether a page gets a Markdown copy: indexable location pages, when the option is on. */
export function hasMarkdown(ctx: LinkContext, page: PlannedPage): boolean {
  return ctx.config.ai.markdown && page.family === "location" && page.index;
}

/** Free text from the data, made safe to sit in a Markdown file: no line can turn into a heading, rule or list. */
const mdText = (value: string) => value.split(/\r?\n/).map((line) => line.replace(/^(\s*)([#>+*-]|\d+\.)(?=\s|$)/, "$1\\$2").replace(/^\s*(-{3,}|={3,})\s*$/, "\\$1")).join("\n");
/** A value used inside a heading or a link label. */
const mdInline = (value: string) => value.replace(/\s+/g, " ").replace(/([\[\]])/g, "\\$1").trim();

/** One location page as Markdown, for assistants that read text rather than HTML. */
export function locationMarkdown(ctx: LinkContext, location: Location, page: PlannedPage): string {
  const format = ctx.config.site.hourFormat;
  const locale = ctx.config.site.locale;
  const currency = currencyFor(ctx, location);
  const lines = [`# ${mdInline(displayName(ctx, location))}`, "", locationAnswer(ctx, location), ""];
  lines.push(`- Address: ${fullAddress(location)}`);
  lines.push(`- Phone: ${displayPhone(location.phone)}`);
  if (location.email) lines.push(`- Email: ${location.email}`);
  lines.push(`- Web page: ${absolute(ctx, page.path)}`);
  lines.push(`- Map: ${mapUrl(ctx, location)}`);
  lines.push(`- Details confirmed: ${formatDate(location.verifiedOn, locale)}`, "");
  if (location.status === "open") {
    lines.push("## Hours", "");
    for (const day of weekTable(location.hours, format)) lines.push(`- ${day.name}: ${day.text}`);
    lines.push("");
    const special = upcomingSpecialHours(location.specialHours, ctx.today, SHOWN_SPECIAL_DAYS);
    if (special.length > 0) {
      lines.push("## Holiday hours", "");
      for (const day of special) lines.push(`- ${formatDate(day.date, locale)}: ${specialDayText(day, format)}`);
      lines.push("");
    }
  }
  lines.push("## About this location", "", mdText(location.localIntro), "");
  const services = servicesAt(ctx, location.id);
  if (services.length > 0) {
    lines.push("## Services", "");
    for (const { service, offering, page: target } of services) {
      const price =
        offering.priceFrom !== undefined && currency
          ? `, from ${new Intl.NumberFormat(locale, { style: "currency", currency, minimumFractionDigits: Number.isInteger(offering.priceFrom) ? 0 : 2, maximumFractionDigits: 2 }).format(offering.priceFrom)}`
          : "";
      // A held page is never offered to a crawler, so the link falls back to the service's own page, or to none.
      const linked = target.index ? target : servicePages(ctx).find((s) => s.service.id === service.id && s.page.index)?.page;
      const label = mdInline(service.name);
      lines.push(`- ${linked ? `[${label}](${absolute(ctx, linked.path)})` : label}${price}: ${mdInline(service.summary)}`);
    }
    lines.push("");
  }
  if (location.directions || location.parking) {
    lines.push("## Getting here", "");
    if (location.directions) lines.push(mdText(location.directions), "");
    if (location.parking) lines.push(mdText(location.parking), "");
  }
  const faqs = faqsFor(ctx, page);
  if (faqs.length > 0) {
    lines.push("## Questions", "");
    for (const faq of faqs) lines.push(`### ${mdInline(faq.question)}`, "", mdText(faq.answer), "");
  }
  if (location.profiles.length > 0) {
    lines.push("## Other profiles", "");
    for (const url of location.profiles) lines.push(`- ${url}`);
    lines.push("");
  }
  return lines.join("\n");
}

/** Every Markdown copy the build should write, as path and body. */
export function markdownFiles(ctx: LinkContext): { path: string; body: string }[] {
  const files: { path: string; body: string }[] = [];
  for (const location of ctx.dataset.locations) {
    const page = ctx.pageById.get(ids.location(location.id));
    if (page && hasMarkdown(ctx, page)) files.push({ path: markdownPath(page), body: locationMarkdown(ctx, location, page) });
  }
  return files;
}

/**
 * llms-full.txt: the brand, its services and every indexable location in one Markdown
 * file, for an assistant that wants the whole picture in a single request.
 */
export function llmsFullTxt(ctx: LinkContext): string {
  const { brand } = ctx.dataset;
  const lines = [`# ${brand.name}`, "", `> ${brand.description}`, ""];
  const services = servicePages(ctx).filter((s) => s.page.index);
  if (services.length > 0) {
    lines.push("## Services", "");
    for (const { service, page } of services) lines.push(`### ${mdInline(service.name)}`, "", mdText(service.description), "", `Page: ${absolute(ctx, page.path)}`, "");
  }
  for (const group of regionGroups(ctx)) {
    for (const { location, page } of group.locations) {
      if (!page.index) continue;
      // Demote the headings by one level so each location sits under the file's own title.
      lines.push(locationMarkdown(ctx, location, page).replace(/^(#+) /gm, "#$1 "), "---", "");
    }
  }
  return lines.join("\n");
}

/** Checks on the built Markdown copies. `read` returns a file's text, or null when it does not exist. */
export function auditMarkdown(ctx: LinkContext, read: (path: string) => string | null): Finding[] {
  const findings: Finding[] = [];
  for (const location of ctx.dataset.locations) {
    const page = ctx.pageById.get(ids.location(location.id));
    if (!page || page.family !== "location") continue;
    const body = read(markdownPath(page));
    if (!hasMarkdown(ctx, page)) {
      if (body !== null) findings.push({ code: "built/markdown-unplanned", severity: "error", where: markdownPath(page), message: "A Markdown copy exists for a page that is held or should have none.", fix: "A held page must not be offered to crawlers in any form." });
      continue;
    }
    if (body === null) findings.push({ code: "built/markdown-missing", severity: "error", where: markdownPath(page), message: "The page links to a Markdown copy that the build did not write." });
    else if (!body.includes(displayPhone(location.phone)) || !body.includes(location.street)) {
      findings.push({ code: "built/markdown-facts", severity: "error", where: markdownPath(page), message: "The Markdown copy does not state the phone number and street from the data." });
    }
  }
  return findings;
}
