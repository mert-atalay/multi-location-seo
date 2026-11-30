// A Model Context Protocol server that gives an AI assistant the approved facts and the
// checks, and nothing that writes.
//
// The intended pairing: this server tells the assistant what is true about each location
// and what the page and its structured data should say. A second connection, to your own
// website's system (WordPress, Webflow, Shopify or another), is what the assistant uses to
// prepare the change there. This server never edits your website or your listings.

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Fetch } from "./adapters/searchConsole";
import { locationAnswer } from "./answer";
import { formatDistance } from "./geo";
import { SHOWN_SPECIAL_DAYS, specialDayText, upcomingSpecialHours, weekTable } from "./hours";
import { absolute, currencyFor, displayName, mapUrl, pageSchema } from "./jsonld";
import { activeAnnouncement, contentLinks, faqsFor, nearbyLocations, servicesAt } from "./links";
import { auditLivePage, fetchPage, liveUrl } from "./live";
import { displayPhone } from "./load";
import { ids, liveLocations } from "./plan";
import { countBySeverity } from "./report";
import type { Site } from "./site";
import type { Location } from "./types";

const INSTRUCTIONS = `This server is read-only. It holds the approved facts for a business with many locations and the checks that guard them.

Rules for using it:
- Treat what get_location returns as the truth for address, phone, hours and services. Never alter, round or "improve" those values, and never add a fact it did not return.
- To change the website, use the user's own connection to their site's system, and prepare changes as drafts when that system allows it. Ask before anything is published.
- After a change is live, call audit_live_page to confirm the page now agrees with the data.
- If a fact looks wrong, tell the user. The fix belongs in the data folder, not on the page.`;

const reply = (value: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] });
const failure = (message: string) => ({ content: [{ type: "text" as const, text: message }], isError: true });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };

/** Everything an assistant needs to write or check one location's page. */
export function locationFacts(site: Site, location: Location): Record<string, unknown> {
  const page = site.pageById.get(ids.location(location.id));
  const currency = currencyFor(site, location);
  const format = site.config.site.hourFormat;
  return {
    id: location.id,
    name: displayName(site, location),
    status: location.status,
    ...(location.opensOn ? { opensOn: location.opensOn } : {}),
    address: {
      street: location.unit ? `${location.unit}, ${location.street}` : location.street,
      city: location.city,
      region: location.region,
      postalCode: location.postalCode,
      country: location.country,
    },
    phone: { international: location.phone, display: displayPhone(location.phone) },
    coordinates: { latitude: location.lat, longitude: location.lng },
    mapLink: mapUrl(site, location),
    hours: weekTable(location.hours, format).map((day) => ({ day: day.name, hours: day.text })),
    holidayHours: upcomingSpecialHours(location.specialHours, site.today, SHOWN_SPECIAL_DAYS).map((day) => ({ date: day.date, hours: specialDayText(day, format) })),
    ...(activeAnnouncement(location, site.today) ? { announcement: activeAnnouncement(location, site.today) } : {}),
    // The facts above as sentences. Use it as written when a page needs a paragraph that states them.
    answer: locationAnswer(site, location),
    localText: location.localIntro,
    ...(location.profiles.length > 0 ? { profilesElsewhere: location.profiles } : {}),
    ...(location.directions ? { directions: location.directions } : {}),
    ...(location.parking ? { parking: location.parking } : {}),
    services: servicesAt(site, location.id).map((entry) => ({
      name: entry.service.name,
      summary: entry.service.summary,
      ...(entry.offering.priceFrom !== undefined ? { priceFrom: entry.offering.priceFrom, currency } : {}),
      ...(entry.offering.localNote ? { localNote: entry.offering.localNote } : {}),
      page: entry.page.path,
    })),
    nearbyLocations: nearbyLocations(site, location.id).map((near) => ({
      name: displayName(site, near.location),
      distance: formatDistance(near.km, site.config.links.distanceUnit),
      page: near.page.path,
    })),
    factsConfirmedOn: location.verifiedOn,
    factsDueForReviewOn: location.reviewBy,
    ...(page
      ? {
          page: {
            path: page.path,
            urlOnThisSite: absolute(site, page.path),
            urlOnLiveSite: liveUrl(site, location),
            title: page.title,
            heading: page.h1,
            metaDescription: page.description,
            mayBeIndexed: page.index,
            ...(page.holdReasons.length > 0 ? { heldBecause: page.holdReasons } : {}),
            questions: faqsFor(site, page).map((faq) => ({ question: faq.question, answer: faq.answer })),
          },
          structuredData: pageSchema(site, page),
        }
      : {}),
  };
}

export function createServer(getSite: () => Site, fetcher: Fetch): McpServer {
  const server = new McpServer({ name: "multi-location-seo", version: "0.3.0" }, { instructions: INSTRUCTIONS });

  server.registerTool(
    "check",
    { title: "Run the data checks", description: "Validate the data folder and the page plan. Returns the errors, warnings and notes with their fixes. Read-only.", annotations: readOnly },
    async () => {
      const site = getSite();
      return reply({ checkedAsOf: site.today, counts: countBySeverity(site.findings), findings: site.findings.slice(0, 200) });
    },
  );

  server.registerTool(
    "plan",
    { title: "Show the page plan", description: "Which pages are built, which are held out of search and why, which combinations were not built, and the redirects for closed locations. Read-only.", annotations: readOnly },
    async () => {
      const site = getSite();
      const families: Record<string, number> = {};
      for (const page of site.pages) families[page.family] = (families[page.family] ?? 0) + 1;
      return reply({
        pagesByType: families,
        held: site.pages.filter((p) => !p.index).map((p) => ({ path: p.path, because: p.holdReasons })),
        notBuilt: site.skipped,
        redirects: site.redirects,
      });
    },
  );

  server.registerTool(
    "list_locations",
    { title: "List locations", description: "Every location that is not permanently closed, with its id, status, page and review dates. Use an id with get_location. Read-only.", annotations: readOnly },
    async () => {
      const site = getSite();
      return reply(
        liveLocations(site.dataset).map((location) => {
          const page = site.pageById.get(ids.location(location.id));
          return {
            id: location.id,
            name: displayName(site, location),
            status: location.status,
            city: `${location.city}, ${location.region}`,
            page: page?.path,
            urlOnLiveSite: liveUrl(site, location),
            mayBeIndexed: page?.index ?? false,
            factsDueForReviewOn: location.reviewBy,
          };
        }),
      );
    },
  );

  server.registerTool(
    "get_location",
    {
      title: "Get one location's approved facts",
      description: "Address, phone, hours, holiday hours, services, local text, the title and description its page should have, and the structured data to publish. These values are the source of truth; copy them exactly. Read-only.",
      inputSchema: { id: z.string().describe("The location id, as returned by list_locations") },
      annotations: readOnly,
    },
    async ({ id }) => {
      const site = getSite();
      const location = liveLocations(site.dataset).find((l) => l.id === id);
      return location ? reply(locationFacts(site, location)) : failure(`No live location has the id "${id}". Call list_locations for the valid ids.`);
    },
  );

  server.registerTool(
    "get_page",
    {
      title: "Get one planned page",
      description: "The title, heading, description, index decision, structured data and internal links for any page in the plan, by its path. Read-only.",
      inputSchema: { path: z.string().describe('Site-relative path with slashes, for example "/services/bike-fitting/"') },
      annotations: readOnly,
    },
    async ({ path }) => {
      const site = getSite();
      const page = site.pages.find((p) => p.path === path);
      if (!page) return failure(`No planned page at "${path}". Call plan, or list_locations, to see what exists.`);
      return reply({
        ...page,
        url: absolute(site, page.path),
        structuredData: pageSchema(site, page),
        linksTo: contentLinks(site, page).map((edge) => ({ path: site.pageById.get(edge.to)!.path, kind: edge.kind })),
      });
    },
  );

  server.registerTool(
    "audit_live_page",
    {
      title: "Check a location's live page against the data",
      description: "Fetches the location's page on the live website and reports where its visible text or structured data disagrees with the approved facts. Makes one web request and changes nothing.",
      inputSchema: { id: z.string().describe("The location id") },
      annotations: { ...readOnly, openWorldHint: true },
    },
    async ({ id }) => {
      const site = getSite();
      const location = liveLocations(site.dataset).find((l) => l.id === id);
      if (!location) return failure(`No live location has the id "${id}".`);
      const url = liveUrl(site, location);
      try {
        const page = await fetchPage(fetcher, url);
        const findings = auditLivePage(site, location, url, page.status, page.html);
        return reply({ url, agreesWithTheData: findings.every((f) => f.severity === "info"), findings });
      } catch (error) {
        return failure(`${url} could not be fetched: ${(error as Error).message}`);
      }
    },
  );

  return server;
}
