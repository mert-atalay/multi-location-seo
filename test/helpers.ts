import { defaults, type Config } from "../engine/config";
import { parseHours } from "../engine/hours";
import { assemble } from "../engine/site";
import type { Brand, Dataset, Faq, Location, Offering, Service } from "../engine/types";

export const TODAY = "2026-11-28";

const INTROS = [
  "The harbour shop sits beside the ferry dock and mostly repairs salt-worn commuter bikes that live outside all winter. A rinse station runs out back, sealed bearings are kept in stock, and a group ride leaves the front step every Saturday morning at eight.",
  "Up the hill, the workshop is built around mountain bikes, with a nitrogen rig for suspension and a clean bench for fork rebuilds. Mechanics ride the local trails on their day off and write the trail conditions on a board by the door each Tuesday.",
  "This family shop opened in an old print works above the river path. Children try bikes in the fenced back lot, trailers are fitted while parents wait, and the Sunday learn-to-ride sessions fill most weeks between late spring and early autumn.",
  "Steel is the speciality at the greenway shop: a brazing bench handles frame repairs, rebuilt touring bikes hang for sale, and dynamo lights get wired to anything that will take them. On market nights the stands move out to the pavement.",
];

let counter = 0;

export function makeLocation(over: Partial<Location> = {}): Location {
  const n = counter++;
  return {
    id: `loc-${n}`,
    slug: `city-${n}-shop`,
    name: `Shop ${n}`,
    status: "open",
    street: `${100 + n} Test Street`,
    city: `City ${n}`,
    region: "BC",
    regionName: "British Columbia",
    postalCode: `V6K ${n}H4`,
    country: "CA",
    lat: 49.2 + n * 0.01,
    lng: -123.1,
    phone: `+1604555${String(1000 + n)}`,
    hours: parseHours("Mo-Fr 09:00-18:00"),
    specialHours: [],
    profiles: [],
    localIntro: INTROS[n % INTROS.length]!,
    verifiedOn: "2026-11-01",
    reviewBy: "2027-05-01",
    row: n + 2,
    ...over,
  };
}

export const brand: Brand = {
  name: "Testco",
  schemaType: "BikeStore",
  category: "bike shop",
  tagline: "Shops for testing",
  description: "Testco is an invented chain used only by the test suite of this project, with a few shops.",
  sameAs: [],
};

export function makeService(id: string, over: Partial<Service> = {}): Service {
  return {
    id,
    slug: id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    summary: `A short summary of the ${id} service for lists.`,
    description: "This description is long enough to pass the thin service check because it explains what is included, how long the work takes, who it is meant for, and what a customer should bring along on the day.",
    row: 2,
    ...over,
  };
}

export function makeDataset(parts: { locations?: Location[]; services?: Service[]; offerings?: Offering[]; faqs?: Faq[] } = {}): Dataset {
  return { dir: "test", brand, locations: parts.locations ?? [], services: parts.services ?? [], offerings: parts.offerings ?? [], faqs: parts.faqs ?? [] };
}

export function makeConfig(over: (config: Config) => void = () => {}): Config {
  const config = structuredClone(defaults);
  config.site.baseUrl = "https://testco.example";
  over(config);
  return config;
}

export function makeSite(dataset: Dataset, config: Config = makeConfig(), today = TODAY) {
  return assemble(dataset, config, today);
}

export const LONG_NOTE =
  "Service here is built around one thing the other shops do not have: a lift rated for heavy cargo bikes, a parts wall stocked for them, and two mechanics trained on the drive systems, so long-tail bikes are booked here and collected the next working day.";
