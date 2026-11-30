// Shared types for the engine. Nothing here touches the file system or the network.

export type Severity = "error" | "warning" | "info";

/** One problem found by a check. `holds` lists page ids kept out of the index because of it. */
export interface Finding {
  code: string;
  severity: Severity;
  /** Where to look: a file and row, or a page URL. */
  where: string;
  message: string;
  /** What to do about it, in one sentence. */
  fix?: string;
  holds?: string[];
}

export type LocationStatus = "open" | "coming-soon" | "temporarily-closed" | "closed";

export type Weekday = "Mo" | "Tu" | "We" | "Th" | "Fr" | "Sa" | "Su";

export interface HoursInterval {
  day: Weekday;
  /** 24-hour "HH:MM". */
  opens: string;
  closes: string;
}

/** Hours for one calendar date that differ from the normal week, such as a public holiday. */
export interface SpecialDay {
  /** ISO date. */
  date: string;
  closed: boolean;
  opens?: string;
  closes?: string;
}

export interface Brand {
  name: string;
  legalName?: string;
  /** Any schema.org LocalBusiness subtype, for example "BikeStore" or "Dentist". */
  schemaType: string;
  /** Lower-case noun used in titles: "bike shop in Calgary". */
  category: string;
  tagline: string;
  description: string;
  logo?: string;
  email?: string;
  priceRange?: string;
  /** Default currency (ISO 4217) when a location's country has no known currency. */
  currency?: string;
  /** Default booking or contact link. A location can override it. */
  bookingUrl?: string;
  bookingLabel?: string;
  sameAs: string[];
}

export interface Location {
  id: string;
  slug: string;
  /** Short name, without the brand: "Kitsilano". */
  name: string;
  status: LocationStatus;
  /** ISO date. Required for coming-soon locations. */
  opensOn?: string;
  street: string;
  unit?: string;
  city: string;
  /** Region code as written in addresses: "BC", "WA". */
  region: string;
  regionName: string;
  postalCode: string;
  /** ISO 3166-1 alpha-2. */
  country: string;
  lat: number;
  lng: number;
  /** E.164, for example +16045550142. */
  phone: string;
  email?: string;
  hours: HoursInterval[];
  /** Holiday and other one-off hours. Past dates are ignored. */
  specialHours: SpecialDay[];
  neighbourhood?: string;
  /** The paragraph only this location could have. The engine checks that it is unique. */
  localIntro: string;
  directions?: string;
  parking?: string;
  manager?: string;
  photo?: string;
  photoAlt?: string;
  /** Google Maps place id, used by the listing check and the map link. */
  placeId?: string;
  bookingUrl?: string;
  /** This location's own pages on other platforms: Apple Maps, Bing, Yelp, Facebook and so on. */
  profiles: string[];
  announcement?: string;
  /** ISO date. The announcement is dropped from the page after this day. */
  announcementExpires?: string;
  /** ISO date the facts in this row were last confirmed by someone who knows. */
  verifiedOn: string;
  /** ISO date the facts must be confirmed again. */
  reviewBy: string;
  /** For closed locations: the id of the location that should receive the redirect. */
  redirectTo?: string;
  /** 1-based row in the source file, for error messages. */
  row: number;
}

export interface Service {
  id: string;
  slug: string;
  name: string;
  /** One sentence, used in lists and meta descriptions. */
  summary: string;
  description: string;
  duration?: string;
  row: number;
}

/** A service offered at a location. */
export interface Offering {
  locationId: string;
  serviceId: string;
  priceFrom?: number;
  /** What is different about this service at this location. Decides whether the pair gets its own page. */
  localNote?: string;
  row: number;
}

export interface Faq {
  /** "brand", "service:<id>" or "location:<id>". */
  scope: string;
  question: string;
  answer: string;
  row: number;
}

export interface Dataset {
  dir: string;
  brand: Brand;
  locations: Location[];
  services: Service[];
  offerings: Offering[];
  faqs: Faq[];
  /** Set by the demo dataset so its reports do not change from day to day. */
  frozenDate?: string;
}

export type PageFamily =
  | "home"
  | "finder"
  | "region"
  | "city"
  | "location"
  | "services"
  | "service"
  | "service-location";

export interface PlannedPage {
  /** Stable id: "location:van-kits", "service-location:van-kits:fitting". */
  id: string;
  family: PageFamily;
  /** Site-relative path with leading and trailing slash. */
  path: string;
  title: string;
  h1: string;
  description: string;
  /** False means the page is built but carries noindex and is left out of the sitemap. */
  index: boolean;
  /** Why the page is held out of the index, when it is. */
  holdReasons: string[];
  /** ISO date for the sitemap. */
  lastmod: string;
  locationId?: string;
  serviceId?: string;
  /** Region key (country and region code, as "CA-BC") and city name for hub pages. */
  region?: string;
  city?: string;
}

/** A page that could exist but was not built, with the reason. */
export interface SkippedPage {
  family: PageFamily;
  key: string;
  reason: string;
}

export type LinkKind = "nav" | "breadcrumb" | "hub" | "nearby" | "service" | "location" | "sibling";

export interface LinkEdge {
  from: string;
  to: string;
  kind: LinkKind;
}

export interface PageLinkStats {
  id: string;
  path: string;
  /** Links from page content, not counting the header and footer. */
  inbound: number;
  outbound: number;
  /** Clicks from the home page. -1 when the page cannot be reached. */
  depth: number;
}

export interface Redirect {
  from: string;
  to: string;
  reason: string;
}
