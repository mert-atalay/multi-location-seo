// schema.org JSON-LD for every page family, written from the same records the visible
// page is rendered from. Nothing is put in the markup that the visitor cannot also read.

import { SHOWN_SPECIAL_DAYS, hoursSchema, specialHoursSchema, upcomingSpecialHours } from "./hours";
import {
  breadcrumbs,
  faqsFor,
  locationsOffering,
  regionGroups,
  servicePages,
  servicesAt,
  type LinkContext,
} from "./links";
import { locationAnswer } from "./answer";
import type { Location, PlannedPage } from "./types";

const CURRENCY: Record<string, string> = { CA: "CAD", US: "USD", GB: "GBP", AU: "AUD", NZ: "NZD", IE: "EUR", DE: "EUR", FR: "EUR", NL: "EUR", ES: "EUR", IT: "EUR" };

export function currencyFor(ctx: LinkContext, location: Location): string | undefined {
  return CURRENCY[location.country] ?? ctx.dataset.brand.currency;
}

export function absolute(ctx: LinkContext, pathOrUrl: string): string {
  return /^https?:\/\//.test(pathOrUrl) ? pathOrUrl : `${ctx.config.site.baseUrl}${pathOrUrl}`;
}

/** A Google Maps link that opens the listing when a place id is known, the coordinates otherwise. */
export function mapUrl(ctx: LinkContext, location: Location): string {
  const query = encodeURIComponent(`${ctx.dataset.brand.name} ${location.name}, ${location.street}, ${location.city}`);
  return location.placeId
    ? `https://www.google.com/maps/search/?api=1&query=${query}&query_place_id=${encodeURIComponent(location.placeId)}`
    : `https://www.google.com/maps/search/?api=1&query=${location.lat},${location.lng}`;
}

export function displayName(ctx: LinkContext, location: Location): string {
  return `${ctx.dataset.brand.name} ${location.name}`;
}

const orgId = (ctx: LinkContext) => `${ctx.config.site.baseUrl}/#organization`;
const locationId = (ctx: LinkContext, page: PlannedPage) => `${absolute(ctx, page.path)}#location`;

function organization(ctx: LinkContext, full: boolean): object {
  const { brand } = ctx.dataset;
  return {
    "@type": "Organization",
    "@id": orgId(ctx),
    name: brand.name,
    url: `${ctx.config.site.baseUrl}/`,
    ...(brand.logo ? { logo: absolute(ctx, brand.logo) } : {}),
    ...(full && brand.legalName ? { legalName: brand.legalName } : {}),
    ...(full ? { description: brand.description } : {}),
    ...(full && brand.email ? { email: brand.email } : {}),
    // The brand's other profiles are in the footer of every page, so they are stated on every page.
    ...(brand.sameAs.length > 0 ? { sameAs: brand.sameAs } : {}),
  };
}

function breadcrumbList(ctx: LinkContext, page: PlannedPage): object | null {
  const trail = breadcrumbs(ctx, page);
  if (trail.length === 0) return null;
  return {
    "@type": "BreadcrumbList",
    itemListElement: [...trail, { name: page.h1, path: page.path }].map((crumb, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: crumb.name,
      item: absolute(ctx, crumb.path),
    })),
  };
}

function faqPage(ctx: LinkContext, page: PlannedPage): object | null {
  const faqs = faqsFor(ctx, page);
  if (faqs.length === 0) return null;
  return {
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: { "@type": "Answer", text: faq.answer },
    })),
  };
}

function localBusiness(ctx: LinkContext, page: PlannedPage, location: Location): object {
  const { brand } = ctx.dataset;
  const currency = currencyFor(ctx, location);
  const offers = servicesAt(ctx, location.id).map((entry) => ({
    "@type": "Offer",
    itemOffered: { "@type": "Service", name: entry.service.name, url: absolute(ctx, entry.page.path) },
    ...(entry.offering.priceFrom !== undefined && currency
      ? { priceSpecification: { "@type": "PriceSpecification", minPrice: entry.offering.priceFrom, priceCurrency: currency } }
      : {}),
  }));
  return {
    "@type": brand.schemaType,
    "@id": locationId(ctx, page),
    name: displayName(ctx, location),
    description: locationAnswer(ctx, location),
    url: absolute(ctx, page.path),
    telephone: location.phone,
    ...(location.email ? { email: location.email } : {}),
    ...(location.photo ? { image: absolute(ctx, location.photo) } : {}),
    ...(brand.priceRange ? { priceRange: brand.priceRange } : {}),
    address: {
      "@type": "PostalAddress",
      streetAddress: location.unit ? `${location.unit}, ${location.street}` : location.street,
      addressLocality: location.city,
      addressRegion: location.region,
      postalCode: location.postalCode,
      addressCountry: location.country,
    },
    geo: { "@type": "GeoCoordinates", latitude: location.lat, longitude: location.lng },
    hasMap: mapUrl(ctx, location),
    ...(location.profiles.length > 0 ? { sameAs: location.profiles } : {}),
    // Hours are only stated for a location that is open to the public right now.
    ...(location.status === "open" && location.hours.length > 0 ? { openingHoursSpecification: hoursSchema(location.hours) } : {}),
    ...(location.status === "open" && upcomingSpecialHours(location.specialHours, ctx.today).length > 0
      ? { specialOpeningHoursSpecification: specialHoursSchema(upcomingSpecialHours(location.specialHours, ctx.today, SHOWN_SPECIAL_DAYS)) }
      : {}),
    parentOrganization: { "@id": orgId(ctx) },
    ...(offers.length > 0 ? { makesOffer: offers } : {}),
  };
}

function itemList(ctx: LinkContext, entries: { name: string; path: string }[]): object {
  return {
    "@type": "ItemList",
    numberOfItems: entries.length,
    itemListElement: entries.map((entry, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: entry.name,
      url: absolute(ctx, entry.path),
    })),
  };
}

/** The JSON-LD graph for one page. */
export function pageSchema(ctx: LinkContext, page: PlannedPage): object {
  const url = absolute(ctx, page.path);
  const graph: (object | null)[] = [organization(ctx, page.family === "home")];
  const location = page.locationId ? ctx.dataset.locations.find((l) => l.id === page.locationId) : undefined;
  const service = page.serviceId ? ctx.dataset.services.find((s) => s.id === page.serviceId) : undefined;
  const webPage = (type: string, extra: object = {}) => ({
    "@type": type,
    "@id": `${url}#webpage`,
    url,
    name: page.title,
    description: page.description,
    inLanguage: ctx.config.site.locale,
    isPartOf: { "@id": `${ctx.config.site.baseUrl}/#website` },
    ...extra,
  });

  switch (page.family) {
    case "home":
      graph.push({
        "@type": "WebSite",
        "@id": `${ctx.config.site.baseUrl}/#website`,
        url: `${ctx.config.site.baseUrl}/`,
        name: ctx.dataset.brand.name,
        publisher: { "@id": orgId(ctx) },
        inLanguage: ctx.config.site.locale,
      });
      graph.push(webPage("WebPage"));
      break;
    case "finder":
    case "region":
    case "city": {
      const groups = regionGroups(ctx);
      const entries =
        page.family === "finder" ? groups.flatMap((g) => g.locations)
        : page.family === "region" ? groups.find((g) => g.region === page.region)?.locations ?? []
        : groups.find((g) => g.region === page.region)?.cities.find((c) => c.city === page.city)?.locations ?? [];
      graph.push(webPage("CollectionPage", { mainEntity: itemList(ctx, entries.map((e) => ({ name: displayName(ctx, e.location), path: e.page.path }))) }));
      break;
    }
    case "location":
      if (location) {
        graph.push(webPage("WebPage", { about: { "@id": locationId(ctx, page) }, dateModified: location.verifiedOn }));
        graph.push(localBusiness(ctx, page, location));
      }
      break;
    case "services":
      graph.push(webPage("CollectionPage", { mainEntity: itemList(ctx, servicePages(ctx).map((s) => ({ name: s.service.name, path: s.page.path }))) }));
      break;
    case "service":
      if (service) {
        graph.push(webPage("WebPage"));
        graph.push({
          "@type": "Service",
          "@id": `${url}#service`,
          name: service.name,
          serviceType: service.name,
          description: service.summary,
          url,
          provider: { "@id": orgId(ctx) },
          areaServed: [...new Set(locationsOffering(ctx, service.id).map((l) => l.location.city))].map((city) => ({ "@type": "City", name: city })),
        });
      }
      break;
    case "service-location":
      if (service && location) {
        const parent = ctx.pages.find((p) => p.family === "location" && p.locationId === location.id);
        const offering = ctx.dataset.offerings.find((o) => o.locationId === location.id && o.serviceId === service.id);
        const currency = currencyFor(ctx, location);
        graph.push(webPage("WebPage", { dateModified: location.verifiedOn }));
        graph.push({
          "@type": "Service",
          "@id": `${url}#service`,
          name: `${service.name} at ${displayName(ctx, location)}`,
          serviceType: service.name,
          description: service.summary,
          url,
          areaServed: { "@type": "City", name: location.city },
          provider: parent
            ? { "@type": ctx.dataset.brand.schemaType, "@id": locationId(ctx, parent), name: displayName(ctx, location), url: absolute(ctx, parent.path), telephone: location.phone }
            : { "@id": orgId(ctx) },
          ...(offering?.priceFrom !== undefined && currency
            ? { offers: { "@type": "Offer", priceSpecification: { "@type": "PriceSpecification", minPrice: offering.priceFrom, priceCurrency: currency } } }
            : {}),
        });
      }
      break;
  }
  graph.push(breadcrumbList(ctx, page), faqPage(ctx, page));
  return { "@context": "https://schema.org", "@graph": graph.filter((node) => node !== null) };
}
