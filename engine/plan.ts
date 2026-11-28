// The page plan: every URL the site will have, decided before anything is rendered.
//
// A page is built only when the data gives it something of its own to say. Combinations
// that would only repeat another page are skipped, with the reason recorded. Pages that
// exist but are not ready for search (thin, copied, stale, not open yet) are "held":
// built for visitors, marked noindex and left out of the sitemap.

import type { Config, PageTemplate, Policy } from "./config";
import { hoursSummary } from "./hours";
import { displayPhone } from "./load";
import { nearDuplicates, type TextItem } from "./similarity";
import { capitalize, clip, fill, listPhrase, slugify, wordCount } from "./text";
import type { Dataset, Finding, Location, Offering, PlannedPage, Redirect, Service, SkippedPage } from "./types";

export const paths = {
  home: () => "/",
  finder: () => "/locations/",
  location: (l: Pick<Location, "slug">) => `/locations/${l.slug}/`,
  serviceLocation: (l: Pick<Location, "slug">, s: Pick<Service, "slug">) => `/locations/${l.slug}/${s.slug}/`,
  region: (regionName: string) => `/areas/${slugify(regionName)}/`,
  city: (regionName: string, city: string) => `/areas/${slugify(regionName)}/${slugify(city)}/`,
  services: () => "/services/",
  service: (s: Pick<Service, "slug">) => `/services/${s.slug}/`,
};

/** Region codes repeat across countries (WA is Washington and Western Australia), so regions are keyed with the country. */
export const regionKey = (l: Pick<Location, "country" | "region">) => `${l.country}-${l.region}`;

export const ids = {
  location: (locationId: string) => `location:${locationId}`,
  serviceLocation: (locationId: string, serviceId: string) => `service-location:${locationId}:${serviceId}`,
  region: (region: string) => `region:${region}`,
  city: (region: string, city: string) => `city:${region}:${slugify(city)}`,
  service: (serviceId: string) => `service:${serviceId}`,
};

export interface Plan {
  pages: PlannedPage[];
  skipped: SkippedPage[];
  redirects: Redirect[];
  findings: Finding[];
}

/** Locations that get a page: everything except closed ones. */
export function liveLocations(dataset: Dataset): Location[] {
  return dataset.locations.filter((l) => l.status !== "closed");
}

function maxDate(dates: string[], fallback: string): string {
  return dates.reduce((max, d) => (d > max ? d : max), dates[0] ?? fallback);
}

export function buildPlan(dataset: Dataset, config: Config, today: string): Plan {
  const { brand } = dataset;
  const q = config.quality;
  const pages: PlannedPage[] = [];
  const skipped: SkippedPage[] = [];
  const findings: Finding[] = [];
  const live = liveLocations(dataset);
  const offeringsAt = (locationId: string) => dataset.offerings.filter((o) => o.locationId === locationId);
  const base = {
    brand: brand.name,
    tagline: brand.tagline,
    brandDescription: brand.description,
    category: brand.category,
    Category: capitalize(brand.category),
    locationCount: live.length,
    serviceCount: dataset.services.length,
  };
  const newest = maxDate(live.map((l) => l.verifiedOn), today);

  const add = (
    page: Omit<PlannedPage, "title" | "h1" | "description" | "index" | "holdReasons">,
    template: PageTemplate,
    values: Record<string, string | number>,
  ): PlannedPage => {
    const all = { ...base, ...values };
    const planned: PlannedPage = {
      ...page,
      title: fill(template.title, all),
      h1: fill(template.h1, all),
      description: clip(fill(template.description, all), q.description.max),
      index: true,
      holdReasons: [],
    };
    pages.push(planned);
    return planned;
  };

  /** Apply a policy: hold the page, or only warn, or fail the build. */
  const apply = (policy: Policy, page: PlannedPage, finding: Omit<Finding, "severity" | "holds">, reason: string) => {
    if (policy === "hold") {
      page.index = false;
      page.holdReasons.push(reason);
      findings.push({ ...finding, severity: "warning", holds: [page.id] });
    } else {
      findings.push({ ...finding, severity: policy === "error" ? "error" : "warning" });
    }
  };

  // ---- fixed pages -------------------------------------------------------
  add({ id: "home", family: "home", path: paths.home(), lastmod: newest }, config.templates.home, {});
  add({ id: "finder", family: "finder", path: paths.finder(), lastmod: newest }, config.templates.finder, {});

  // ---- region and city hubs ----------------------------------------------
  const regions = new Map<string, Location[]>();
  for (const location of live) regions.set(regionKey(location), [...(regions.get(regionKey(location)) ?? []), location]);
  for (const [key, inRegion] of regions) {
    const regionName = inRegion[0]!.regionName;
    const region = inRegion[0]!.region;
    const cities = new Map<string, Location[]>();
    for (const location of inRegion) cities.set(location.city, [...(cities.get(location.city) ?? []), location]);

    if (inRegion.length < config.families.regionHubs.minLocations) {
      skipped.push({ family: "region", key: regionName, reason: `Only ${inRegion.length} location; a hub would repeat that location's page.` });
    } else {
      add(
        { id: ids.region(key), family: "region", path: paths.region(regionName), lastmod: maxDate(inRegion.map((l) => l.verifiedOn), today), region: key },
        config.templates.region,
        { region, regionName, locationCount: inRegion.length, cityList: listPhrase([...cities.keys()].sort()) },
      );
    }
    for (const [city, inCity] of cities) {
      // A city hub sits under its region hub, so it needs the region hub to exist too.
      const regionHubExists = inRegion.length >= config.families.regionHubs.minLocations;
      if (inCity.length < config.families.cityHubs.minLocations || !regionHubExists) {
        // A city with one location is the normal case and not worth a line in the report.
        if (inCity.length >= 2) {
          skipped.push({
            family: "city",
            key: `${city}, ${region}`,
            reason: regionHubExists
              ? `Only ${inCity.length} locations (minimum ${config.families.cityHubs.minLocations}).`
              : "Its region has no hub page to sit under.",
          });
        }
        continue;
      }
      add(
        { id: ids.city(key, city), family: "city", path: paths.city(regionName, city), lastmod: maxDate(inCity.map((l) => l.verifiedOn), today), region: key, city },
        config.templates.city,
        { region, regionName, city, locationCount: inCity.length, locationList: listPhrase(inCity.map((l) => l.name)) },
      );
    }
  }

  // ---- location pages ----------------------------------------------------
  const locationPages = new Map<string, PlannedPage>();
  for (const location of live) {
    const where = `locations row ${location.row} (${location.id})`;
    const page = add(
      { id: ids.location(location.id), family: "location", path: paths.location(location), lastmod: location.verifiedOn, locationId: location.id },
      config.templates.location,
      {
        location: location.name,
        street: location.street,
        city: location.city,
        region: location.region,
        regionName: location.regionName,
        phone: displayPhone(location.phone),
        hoursToday: location.status === "open" ? hoursSummary(location.hours, config.site.hourFormat) : "",
      },
    );
    locationPages.set(location.id, page);

    if (location.status === "coming-soon" && q.comingSoon === "noindex") {
      page.index = false;
      page.holdReasons.push(`not open yet (opens ${location.opensOn})`);
    }
    if (location.status === "coming-soon" && location.opensOn && location.opensOn < today) {
      findings.push({
        code: "content/opening-date-passed",
        severity: "warning",
        where,
        message: `The opening date ${location.opensOn} has passed but the status is still "coming-soon".`,
        fix: 'If the location has opened, set status to "open" and fill in its hours. If not, correct opens_on.',
      });
    }
    const introWords = wordCount(location.localIntro);
    if (introWords < q.minLocalIntroWords) {
      apply(
        q.thinContent,
        page,
        {
          code: "content/thin-location",
          where,
          message: `local_intro has ${introWords} words; the minimum is ${q.minLocalIntroWords}. Without it the page says nothing the other location pages do not.`,
          fix: "Write what is true only of this location: the building, the street, who runs it, what people come here for.",
        },
        "local text too short",
      );
    }
    if (location.announcement && location.announcementExpires && location.announcementExpires < today) {
      findings.push({
        code: "content/expired-announcement",
        severity: "info",
        where,
        message: `The announcement ended on ${location.announcementExpires} and is no longer shown.`,
        fix: "Clear the announcement fields when convenient.",
      });
    }
    if (location.reviewBy < today) {
      apply(
        q.staleFacts,
        page,
        {
          code: "content/stale-facts",
          where,
          message: `The facts were due for review on ${location.reviewBy} (last confirmed ${location.verifiedOn}).`,
          fix: "Confirm hours, phone, address and services with the location, then update verified_on and review_by.",
        },
        "facts overdue for review",
      );
    }
  }

  // Location pages that reuse each other's local text.
  const locationTexts: TextItem[] = live
    .filter((l) => wordCount(l.localIntro) >= 8)
    .map((l) => ({
      id: l.id,
      text: [l.localIntro, l.directions ?? "", l.parking ?? ""].join(" "),
      masks: [l.name, l.city, l.neighbourhood ?? "", l.regionName, l.street],
    }));
  for (const pair of nearDuplicates(locationTexts, q.nearDuplicateThreshold)) {
    for (const [self, other] of [[pair.a, pair.b], [pair.b, pair.a]] as const) {
      const location = live.find((l) => l.id === self)!;
      apply(
        q.nearDuplicate,
        locationPages.get(self)!,
        {
          code: "content/near-duplicate",
          where: `locations row ${location.row} (${self})`,
          message: `The local text is ${Math.round(pair.score * 100)}% the same as ${other} once place names are ignored.`,
          fix: "Rewrite one of the two so each describes its own location. Swapping the name is not enough.",
        },
        `local text copies ${other}`,
      );
    }
  }

  // ---- services ----------------------------------------------------------
  const liveIds = new Set(live.map((l) => l.id));
  for (const service of dataset.services) {
    const offeredAt = dataset.offerings.filter((o) => o.serviceId === service.id && liveIds.has(o.locationId));
    if (offeredAt.length === 0) {
      skipped.push({ family: "service", key: service.name, reason: "No live location offers this service." });
      continue;
    }
    add(
      { id: ids.service(service.id), family: "service", path: paths.service(service), lastmod: newest, serviceId: service.id },
      config.templates.service,
      { service: service.name, serviceSummary: service.summary, locationCount: offeredAt.length },
    );
    if (wordCount(service.description) < 30) {
      findings.push({
        code: "content/thin-service",
        severity: "warning",
        where: `services row ${service.row} (${service.id})`,
        message: `The description has ${wordCount(service.description)} words. A service page needs enough to answer what is included, how long it takes and who it is for.`,
      });
    }
  }

  // The services index is only worth a page when there is at least one service page to list.
  if (pages.some((p) => p.family === "service")) {
    add({ id: "services", family: "services", path: paths.services(), lastmod: newest }, config.templates.services, {});
  }

  // ---- service at location -----------------------------------------------
  const pairPages: { page: PlannedPage; offering: Offering; location: Location }[] = [];
  for (const location of live) {
    for (const offering of offeringsAt(location.id)) {
      const service = dataset.services.find((s) => s.id === offering.serviceId);
      if (!service) continue;
      const key = `${service.name} at ${location.name}`;
      if (!config.families.serviceLocation.enabled) continue;
      if (location.status === "coming-soon") {
        skipped.push({ family: "service-location", key, reason: "The location is not open yet." });
        continue;
      }
      const noteWords = wordCount(offering.localNote ?? "");
      if (noteWords < config.families.serviceLocation.minLocalWords) {
        skipped.push({
          family: "service-location",
          key,
          reason:
            noteWords === 0
              ? "No local note, so the page would only repeat the service page. The service is listed on the location page instead."
              : `Local note has ${noteWords} words (minimum ${config.families.serviceLocation.minLocalWords}). The service is listed on the location page instead.`,
        });
        continue;
      }
      const page = add(
        {
          id: ids.serviceLocation(location.id, service.id),
          family: "service-location",
          path: paths.serviceLocation(location, service),
          lastmod: location.verifiedOn,
          locationId: location.id,
          serviceId: service.id,
        },
        config.templates.serviceLocation,
        { service: service.name, serviceSummary: service.summary, location: location.name, street: location.street, city: location.city, region: location.region },
      );
      pairPages.push({ page, offering, location });
      // A page about a location cannot be more trustworthy than the location's own page.
      const parent = locationPages.get(location.id)!;
      if (!parent.index) {
        page.index = false;
        page.holdReasons.push("its location page is held");
      }
    }
  }
  const pairTexts: TextItem[] = pairPages.map(({ page, offering, location }) => ({
    id: page.id,
    text: offering.localNote ?? "",
    masks: [location.name, location.city, location.neighbourhood ?? "", location.regionName, location.street],
  }));
  for (const pair of nearDuplicates(pairTexts, q.nearDuplicateThreshold)) {
    for (const [self, other] of [[pair.a, pair.b], [pair.b, pair.a]] as const) {
      const entry = pairPages.find((p) => p.page.id === self)!;
      apply(
        q.nearDuplicate,
        entry.page,
        {
          code: "content/near-duplicate",
          where: `offerings row ${entry.offering.row} (${entry.offering.locationId}, ${entry.offering.serviceId})`,
          message: `The local note is ${Math.round(pair.score * 100)}% the same as ${other.replace("service-location:", "")} once place names are ignored.`,
          fix: "Describe what is different about this service at this location, or clear the note so the pair has no page of its own.",
        },
        `local note copies ${other.replace("service-location:", "")}`,
      );
    }
  }

  // ---- checks on the finished plan ---------------------------------------
  const byPath = new Map<string, PlannedPage>();
  const byTitle = new Map<string, PlannedPage>();
  for (const page of pages) {
    const clash = byPath.get(page.path);
    if (clash) {
      findings.push({ code: "page/duplicate-url", severity: "error", where: page.path, message: `${page.id} and ${clash.id} would both be built at this URL.`, fix: "Change one of the slugs." });
    } else byPath.set(page.path, page);

    if (/\{\w+\}/.test(`${page.title} ${page.h1} ${page.description}`)) {
      findings.push({ code: "page/unfilled-token", severity: "error", where: page.path, message: "The title, heading or description contains a {token} the engine does not know.", fix: "Check the templates in mlseo.config.ts against the token list in docs/templates.md." });
    }
    if (!page.index) continue;
    const sameTitle = byTitle.get(page.title.toLowerCase());
    if (sameTitle) {
      findings.push({ code: "page/duplicate-title", severity: "error", where: page.path, message: `Same title as ${sameTitle.path}: "${page.title}".`, fix: "Two locations probably share a name. Make the names or the title template distinguish them." });
    } else byTitle.set(page.title.toLowerCase(), page);
    if (page.title.length > q.title.max || page.title.length < q.title.min) {
      findings.push({ code: "page/title-length", severity: "warning", where: page.path, message: `The title is ${page.title.length} characters (aim for ${q.title.min} to ${q.title.max}): "${page.title}".` });
    }
    if (page.description.length < q.description.min) {
      findings.push({ code: "page/description-length", severity: "warning", where: page.path, message: `The description is ${page.description.length} characters (aim for at least ${q.description.min}).` });
    }
  }

  // ---- redirects for closed locations ------------------------------------
  const redirects: Redirect[] = [];
  for (const closed of dataset.locations.filter((l) => l.status === "closed")) {
    const target = live.find((l) => l.id === closed.redirectTo);
    if (!target) continue;
    const reason = `${closed.name} closed; sent to ${target.name}`;
    redirects.push({ from: paths.location(closed), to: paths.location(target), reason });
    redirects.push({ from: `${paths.location(closed)}*`, to: paths.location(target), reason });
  }

  return { pages, skipped, redirects, findings };
}
