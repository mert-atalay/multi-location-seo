// Internal links. The page templates ask these functions what to link to, and the link
// graph is built from the same functions, so the report describes what is really rendered.

import type { Config } from "./config";
import { haversineKm } from "./geo";
import { ids, liveLocations, regionKey } from "./plan";
import type { Dataset, Faq, LinkEdge, Location, Offering, PageLinkStats, PlannedPage, Service, Finding } from "./types";

/** What the link functions need to know about the site. */
export interface LinkContext {
  config: Config;
  dataset: Dataset;
  today: string;
  pages: PlannedPage[];
  pageById: Map<string, PlannedPage>;
}

export interface Crumb {
  name: string;
  path: string;
}

export interface NearbyLocation {
  location: Location;
  page: PlannedPage;
  km: number;
}

export interface ServiceLink {
  service: Service;
  offering: Offering;
  /** The service-at-location page when the pair has one, the general service page otherwise. */
  page: PlannedPage;
  hasOwnPage: boolean;
}

export interface LocationLink {
  location: Location;
  offering: Offering;
  /** The service-at-location page when the pair has one, the location page otherwise. */
  page: PlannedPage;
  hasOwnPage: boolean;
}

export interface CityGroup {
  city: string;
  page?: PlannedPage;
  locations: { location: Location; page: PlannedPage }[];
}

export interface RegionGroup {
  /** Region key, as "CA-BC". */
  region: string;
  regionName: string;
  page?: PlannedPage;
  cities: CityGroup[];
  locations: { location: Location; page: PlannedPage }[];
}

const locationPage = (ctx: LinkContext, locationId: string) => ctx.pageById.get(ids.location(locationId));

/** Live locations grouped by region and city, alphabetical, with hub pages where they exist. */
export function regionGroups(ctx: LinkContext): RegionGroup[] {
  const groups = new Map<string, RegionGroup>();
  for (const location of liveLocations(ctx.dataset)) {
    const page = locationPage(ctx, location.id);
    if (!page) continue;
    const key = regionKey(location);
    let group = groups.get(key);
    if (!group) {
      const hub = ctx.pageById.get(ids.region(key));
      group = { region: key, regionName: location.regionName, cities: [], locations: [], ...(hub ? { page: hub } : {}) };
      groups.set(key, group);
    }
    group.locations.push({ location, page });
    let city = group.cities.find((c) => c.city === location.city);
    if (!city) {
      const hub = ctx.pageById.get(ids.city(key, location.city));
      city = { city: location.city, locations: [], ...(hub ? { page: hub } : {}) };
      group.cities.push(city);
    }
    city.locations.push({ location, page });
  }
  const sorted = [...groups.values()].sort((a, b) => a.regionName.localeCompare(b.regionName));
  for (const group of sorted) {
    group.cities.sort((a, b) => a.city.localeCompare(b.city));
    group.locations.sort((a, b) => a.location.city.localeCompare(b.location.city) || a.location.name.localeCompare(b.location.name));
    for (const city of group.cities) city.locations.sort((a, b) => a.location.name.localeCompare(b.location.name));
  }
  return sorted;
}

/** The closest other live locations, nearest first, within the configured distance. */
export function nearbyLocations(ctx: LinkContext, locationId: string): NearbyLocation[] {
  const origin = ctx.dataset.locations.find((l) => l.id === locationId);
  if (!origin) return [];
  return liveLocations(ctx.dataset)
    .filter((l) => l.id !== locationId)
    .map((location) => ({ location, page: locationPage(ctx, location.id), km: haversineKm(origin, location) }))
    .filter((n): n is NearbyLocation => n.page !== undefined && n.km <= ctx.config.links.nearbyMaxKm)
    .sort((a, b) => a.km - b.km)
    .slice(0, ctx.config.links.nearbyCount);
}

/** Services offered at a location, in the order of the services file. */
export function servicesAt(ctx: LinkContext, locationId: string): ServiceLink[] {
  const out: ServiceLink[] = [];
  for (const service of ctx.dataset.services) {
    const offering = ctx.dataset.offerings.find((o) => o.locationId === locationId && o.serviceId === service.id);
    if (!offering) continue;
    const own = ctx.pageById.get(ids.serviceLocation(locationId, service.id));
    const page = own ?? ctx.pageById.get(ids.service(service.id));
    if (page) out.push({ service, offering, page, hasOwnPage: own !== undefined });
  }
  return out;
}

/** Live locations offering a service, alphabetical by city. */
export function locationsOffering(ctx: LinkContext, serviceId: string): LocationLink[] {
  const out: LocationLink[] = [];
  for (const location of liveLocations(ctx.dataset)) {
    const offering = ctx.dataset.offerings.find((o) => o.locationId === location.id && o.serviceId === serviceId);
    if (!offering) continue;
    const own = ctx.pageById.get(ids.serviceLocation(location.id, serviceId));
    const page = own ?? locationPage(ctx, location.id);
    if (page) out.push({ location, offering, page, hasOwnPage: own !== undefined });
  }
  return out.sort((a, b) => a.location.city.localeCompare(b.location.city) || a.location.name.localeCompare(b.location.name));
}

export function servicePages(ctx: LinkContext): { service: Service; page: PlannedPage }[] {
  return ctx.dataset.services
    .map((service) => ({ service, page: ctx.pageById.get(ids.service(service.id)) }))
    .filter((s): s is { service: Service; page: PlannedPage } => s.page !== undefined);
}

/** The trail from the home page to this page, not including the page itself. */
export function breadcrumbs(ctx: LinkContext, page: PlannedPage): Crumb[] {
  const home: Crumb = { name: "Home", path: "/" };
  const finder = ctx.pageById.get("finder")!;
  const trail: Crumb[] = [home];
  const location = page.locationId ? ctx.dataset.locations.find((l) => l.id === page.locationId) : undefined;
  const hubCrumbs = (region: string | undefined, city: string | undefined) => {
    const regionHub = region ? ctx.pageById.get(ids.region(region)) : undefined;
    const cityHub = region && city ? ctx.pageById.get(ids.city(region, city)) : undefined;
    const regionName = ctx.dataset.locations.find((l) => regionKey(l) === region)?.regionName ?? region ?? "";
    if (regionHub) trail.push({ name: regionName, path: regionHub.path });
    if (cityHub) trail.push({ name: city!, path: cityHub.path });
  };
  switch (page.family) {
    case "home":
      return [];
    case "finder":
    case "services":
      break;
    case "region":
      trail.push({ name: "Locations", path: finder.path });
      break;
    case "city":
      trail.push({ name: "Locations", path: finder.path });
      hubCrumbs(page.region, undefined);
      break;
    case "location":
      trail.push({ name: "Locations", path: finder.path });
      hubCrumbs(location ? regionKey(location) : undefined, location?.city);
      break;
    case "service": {
      const index = ctx.pageById.get("services");
      if (index) trail.push({ name: "Services", path: index.path });
      break;
    }
    case "service-location": {
      trail.push({ name: "Locations", path: finder.path });
      const parent = location ? locationPage(ctx, location.id) : undefined;
      if (location && parent) trail.push({ name: location.name, path: parent.path });
      break;
    }
  }
  return trail;
}

/** FAQs shown on a page. They are only marked up as FAQPage where they are visible. */
export function faqsFor(ctx: LinkContext, page: PlannedPage): Faq[] {
  const scope =
    page.family === "home" ? "brand"
    : page.family === "service" ? `service:${page.serviceId}`
    : page.family === "location" ? `location:${page.locationId}`
    : null;
  return scope ? ctx.dataset.faqs.filter((f) => f.scope === scope) : [];
}

/** The announcement for a location, unless its end date has passed. */
export function activeAnnouncement(location: Location, today: string): string | undefined {
  if (!location.announcement || !location.announcementExpires) return undefined;
  return location.announcementExpires >= today ? location.announcement : undefined;
}

/** Links in the header and footer of every page. */
export function navLinks(ctx: LinkContext): { header: Crumb[]; footer: Crumb[] } {
  const services = ctx.pageById.get("services");
  const header: Crumb[] = [
    { name: "Locations", path: ctx.pageById.get("finder")!.path },
    ...(services ? [{ name: "Services", path: services.path }] : []),
  ];
  const footer: Crumb[] = regionGroups(ctx)
    .filter((g) => g.page)
    .map((g) => ({ name: g.regionName, path: g.page!.path }));
  return { header, footer };
}

/** Every link the templates render in the body of a page. */
export function contentLinks(ctx: LinkContext, page: PlannedPage): LinkEdge[] {
  const edges: LinkEdge[] = [];
  const link = (to: PlannedPage | undefined, kind: LinkEdge["kind"]) => {
    if (to && to.id !== page.id) edges.push({ from: page.id, to: to.id, kind });
  };
  const byPath = new Map(ctx.pages.map((p) => [p.path, p]));
  for (const crumb of breadcrumbs(ctx, page)) link(byPath.get(crumb.path), "breadcrumb");

  switch (page.family) {
    case "home":
      link(ctx.pageById.get("finder"), "hub");
      link(ctx.pageById.get("services"), "hub");
      for (const group of regionGroups(ctx)) link(group.page, "hub");
      for (const { page: servicePage } of servicePages(ctx)) link(servicePage, "service");
      break;
    case "finder":
      for (const group of regionGroups(ctx)) {
        link(group.page, "hub");
        for (const entry of group.locations) link(entry.page, "location");
      }
      break;
    case "region": {
      const group = regionGroups(ctx).find((g) => g.region === page.region);
      for (const city of group?.cities ?? []) link(city.page, "hub");
      for (const entry of group?.locations ?? []) link(entry.page, "location");
      break;
    }
    case "city": {
      const group = regionGroups(ctx).find((g) => g.region === page.region);
      const city = group?.cities.find((c) => c.city === page.city);
      for (const entry of city?.locations ?? []) link(entry.page, "location");
      break;
    }
    case "location":
      for (const entry of servicesAt(ctx, page.locationId!)) link(entry.page, "service");
      for (const entry of nearbyLocations(ctx, page.locationId!)) link(entry.page, "nearby");
      break;
    case "services":
      for (const { page: servicePage } of servicePages(ctx)) link(servicePage, "service");
      break;
    case "service":
      for (const entry of locationsOffering(ctx, page.serviceId!)) link(entry.page, "location");
      for (const { page: other } of servicePages(ctx)) link(other, "sibling");
      break;
    case "service-location": {
      link(ctx.pageById.get(ids.service(page.serviceId!)), "service");
      for (const entry of servicesAt(ctx, page.locationId!)) {
        if (entry.service.id !== page.serviceId) link(entry.page, "sibling");
      }
      for (const near of nearbyLocations(ctx, page.locationId!)) {
        const same = ctx.pageById.get(ids.serviceLocation(near.location.id, page.serviceId!));
        if (same) link(same, "nearby");
      }
      break;
    }
  }
  // A page can reach the same target twice (a breadcrumb and a list); keep one edge per pair.
  const seen = new Set<string>();
  return edges.filter((e) => (seen.has(e.to) ? false : (seen.add(e.to), true)));
}

export interface LinkGraph {
  edges: LinkEdge[];
  stats: PageLinkStats[];
  findings: Finding[];
}

export function buildGraph(ctx: LinkContext): LinkGraph {
  const edges: LinkEdge[] = [];
  const nav = navLinks(ctx);
  const byPath = new Map(ctx.pages.map((p) => [p.path, p]));
  for (const page of ctx.pages) {
    edges.push(...contentLinks(ctx, page));
    for (const crumb of [{ name: "Home", path: "/" }, ...nav.header, ...nav.footer]) {
      const to = byPath.get(crumb.path);
      if (to && to.id !== page.id) edges.push({ from: page.id, to: to.id, kind: "nav" });
    }
  }

  const inbound = new Map<string, number>();
  const outbound = new Map<string, number>();
  const next = new Map<string, string[]>();
  for (const edge of edges) {
    next.set(edge.from, [...(next.get(edge.from) ?? []), edge.to]);
    if (edge.kind === "nav") continue;
    inbound.set(edge.to, (inbound.get(edge.to) ?? 0) + 1);
    outbound.set(edge.from, (outbound.get(edge.from) ?? 0) + 1);
  }
  const depth = new Map<string, number>([["home", 0]]);
  const queue = ["home"];
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const to of next.get(current) ?? []) {
      if (depth.has(to)) continue;
      depth.set(to, depth.get(current)! + 1);
      queue.push(to);
    }
  }

  const stats: PageLinkStats[] = ctx.pages.map((page) => ({
    id: page.id,
    path: page.path,
    inbound: inbound.get(page.id) ?? 0,
    outbound: outbound.get(page.id) ?? 0,
    depth: depth.get(page.id) ?? -1,
  }));

  const findings: Finding[] = [];
  const q = ctx.config.quality;
  for (const stat of stats) {
    const page = ctx.pageById.get(stat.id)!;
    if (page.family === "home") continue;
    if (stat.depth === -1) {
      findings.push({ code: "links/unreachable", severity: "error", where: stat.path, message: "No page links to this one, so visitors and crawlers can only find it through the sitemap." });
      continue;
    }
    if (!page.index) continue;
    if (stat.depth > q.maxClickDepth) {
      findings.push({ code: "links/too-deep", severity: "warning", where: stat.path, message: `This page is ${stat.depth} clicks from the home page (limit ${q.maxClickDepth}).` });
    }
    const deepPage = page.family === "location" || page.family === "service-location";
    if (deepPage && stat.inbound < q.minInboundLinks) {
      findings.push({
        code: "links/few-inbound",
        severity: "warning",
        where: stat.path,
        message: `Only ${stat.inbound} page${stat.inbound === 1 ? " links" : "s link"} here from page content (aim for ${q.minInboundLinks} or more).`,
        fix: "This usually means the location has no neighbours within the nearby distance and no hub. Raise links.nearbyMaxKm, or accept it for an isolated location.",
      });
    }
  }
  return { edges, stats, findings };
}
