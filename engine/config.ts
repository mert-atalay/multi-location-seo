// Configuration shape and defaults. Your own values go in mlseo.config.ts at the repo root.

export type Policy = "hold" | "warn" | "error";

export interface Config {
  site: {
    /** Public origin without a trailing slash. Canonicals, the sitemap and schema ids are built from it. */
    baseUrl: string;
    /** BCP 47 tag for <html lang> and date formatting. */
    locale: string;
    hourFormat: "12h" | "24h";
    /**
     * IANA time zone, for example "America/Toronto". "Today" is worked out in this zone,
     * which decides when holiday hours and announcements expire. Empty uses the zone of
     * the computer running the build, which on most CI services is UTC.
     */
    timeZone: string;
  };
  /** "auto" uses data/ when it exists and the bundled demo otherwise. */
  dataDir: string;
  /** Remote files that `mlseo pull` copies into data/, keyed by file name. A published Google Sheet CSV link works. */
  sources: Record<string, string>;
  families: {
    /** A region or city hub is only built when it lists at least this many live locations. */
    regionHubs: { minLocations: number };
    cityHubs: { minLocations: number };
    /** A service-at-location page is only built when the pair has its own local note of at least this many words. */
    serviceLocation: { enabled: boolean; minLocalWords: number };
  };
  quality: {
    minLocalIntroWords: number;
    /** 0 to 1. Two pages whose local text overlaps more than this, after place names are masked, count as near-duplicates. */
    nearDuplicateThreshold: number;
    thinContent: Policy;
    nearDuplicate: Policy;
    /** What to do when a location's review_by date has passed. */
    staleFacts: Policy;
    comingSoon: "index" | "noindex";
    title: { min: number; max: number };
    description: { min: number; max: number };
    maxClickDepth: number;
    /** Indexable pages with fewer content links pointing at them get a warning. */
    minInboundLinks: number;
  };
  links: {
    nearbyCount: number;
    nearbyMaxKm: number;
    distanceUnit: "km" | "mi";
  };
  listings: {
    /**
     * Query string added to the website link pushed to Google Business Profile, so visits
     * from listings can be told apart in analytics. Leave empty for a plain link.
     * Example: "utm_source=google&utm_medium=organic&utm_campaign=business-profile"
     */
    websiteParams: string;
    /** `mlseo listings` warns about any listing rated below this. */
    minRating: number;
  };
  /** Local rank grid: `mlseo grid`. */
  grid: {
    /** "places" uses the Google Places API with your Maps key. "dataforseo" reads Google Maps results through DataForSEO. */
    provider: "places" | "dataforseo";
    /** Points per side. 5 means a 5 by 5 grid of 25 searches per keyword per location. */
    size: number;
    /** Distance between neighbouring grid points. */
    spacingKm: number;
    /** What customers type, for example "bike shop" or "bike repair near me". */
    keywords: string[];
    /** Language of the search, as a two-letter code. */
    language: string;
  };
  /** Checking a site that this kit does not build: `mlseo live`. */
  live: {
    /**
     * Where each location's page is on your existing site. {slug} and {id} are replaced.
     * Leave empty to check this kit's own URLs under site.baseUrl.
     * Example: "https://www.example.com/stores/{slug}/"
     */
    locationUrl: string;
  };
  /** AI search: what the site tells AI crawlers and what it offers them. See docs/ai-search.md. */
  ai: {
    /**
     * "disallow" adds robots.txt rules that turn away crawlers collecting text to train
     * models. Crawlers that power AI search and assistants are never blocked by this.
     */
    training: "allow" | "disallow";
    /**
     * A Content-Signal line for robots.txt (contentsignals.org), stating what fetched
     * content may be used for. Example: "search=yes, ai-input=yes, ai-train=no". Empty writes none.
     */
    contentSignal: string;
    /** Write a Markdown copy of each indexable location page, and llms-full.txt. */
    markdown: boolean;
  };
  /** AI answer check: `mlseo answers`. */
  answers: {
    /** Which assistants to ask. Each needs its own key in .env. */
    engines: ("openai" | "perplexity" | "gemini")[];
    /**
     * The questions, as a customer would ask them. Tokens: {category}, {service} (the first
     * service the location offers), {area} (neighbourhood and city), {city}, {region}.
     */
    prompts: string[];
    /** How many times each question is asked. Answers vary, so more runs give a steadier share. */
    runs: number;
    /** Model per engine. Change these when a provider retires one. */
    models: { openai: string; perplexity: string; gemini: string };
  };
  /** Title, heading and description patterns. Tokens in {braces} are filled per page. */
  templates: {
    home: PageTemplate;
    finder: PageTemplate;
    region: PageTemplate;
    city: PageTemplate;
    location: PageTemplate;
    services: PageTemplate;
    service: PageTemplate;
    serviceLocation: PageTemplate;
  };
}

export interface PageTemplate {
  title: string;
  h1: string;
  description: string;
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };

export const defaults: Config = {
  site: { baseUrl: "https://example.com", locale: "en-CA", hourFormat: "12h", timeZone: "" },
  dataDir: "auto",
  sources: {},
  families: {
    regionHubs: { minLocations: 2 },
    cityHubs: { minLocations: 2 },
    serviceLocation: { enabled: true, minLocalWords: 40 },
  },
  quality: {
    minLocalIntroWords: 40,
    nearDuplicateThreshold: 0.5,
    thinContent: "hold",
    nearDuplicate: "hold",
    staleFacts: "warn",
    comingSoon: "noindex",
    title: { min: 10, max: 70 },
    description: { min: 70, max: 160 },
    maxClickDepth: 3,
    minInboundLinks: 2,
  },
  links: { nearbyCount: 3, nearbyMaxKm: 75, distanceUnit: "km" },
  listings: { websiteParams: "", minRating: 4.0 },
  grid: { provider: "places", size: 5, spacingKm: 1.5, keywords: [], language: "en" },
  live: { locationUrl: "" },
  ai: { training: "allow", contentSignal: "", markdown: true },
  answers: {
    engines: ["openai"],
    prompts: ["Which {category} would you recommend in {area}?", "Where can I get {service} in {area}?"],
    runs: 1,
    models: { openai: "gpt-6-luna", perplexity: "perplexity/sonar", gemini: "gemini-3.5-flash-lite" },
  },
  templates: {
    home: {
      title: "{brand} | {tagline}",
      h1: "{tagline}",
      description: "{brandDescription}",
    },
    finder: {
      title: "All {brand} locations",
      h1: "Find a {brand} near you",
      description: "Addresses, opening hours and phone numbers for all {locationCount} {brand} locations.",
    },
    region: {
      title: "{brand} locations in {regionName}",
      h1: "{brand} in {regionName}",
      description: "{brand} has {locationCount} locations in {regionName}: {cityList}. Addresses, hours and services for each.",
    },
    city: {
      title: "{brand} locations in {city}, {region}",
      h1: "{brand} in {city}",
      description: "{brand} has {locationCount} locations in {city}: {locationList}. Addresses, hours and services for each.",
    },
    location: {
      title: "{brand} {location} | {Category} in {city}, {region}",
      h1: "{brand} {location}",
      description: "{brand} {location} at {street}, {city}. {hoursToday} Call {phone} or see services, hours and directions.",
    },
    services: {
      title: "{brand} services",
      h1: "What we do",
      description: "The {serviceCount} services {brand} offers, with the locations that provide each one.",
    },
    service: {
      title: "{service} | {brand}",
      h1: "{service}",
      description: "{serviceSummary} Available at {locationCount} {brand} locations.",
    },
    serviceLocation: {
      title: "{service} in {city} | {brand} {location}",
      h1: "{service} at {brand} {location}",
      description: "{service} at {brand} {location}, {street}, {city}. {serviceSummary}",
    },
  },
};

function merge<T>(base: T, over: DeepPartial<T> | undefined): T {
  if (over === undefined) return base;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over as Record<string, unknown>)) {
    if (value === undefined) continue;
    const current = out[key];
    const bothObjects =
      typeof value === "object" && value !== null && !Array.isArray(value) &&
      typeof current === "object" && current !== null && !Array.isArray(current);
    // `sources` is a free-form map, so it is replaced rather than merged key by key.
    out[key] = bothObjects && key !== "sources" ? merge(current, value as DeepPartial<typeof current>) : value;
  }
  return out as T;
}

/** Fill in every option you leave out with the default. */
export function defineConfig(user: DeepPartial<Config>): Config {
  const config = merge(defaults, user);
  config.site.baseUrl = config.site.baseUrl.replace(/\/+$/, "");
  return config;
}
