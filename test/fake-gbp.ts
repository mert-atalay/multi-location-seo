// Runs the real command-line tool against stand-in Business Profile listings, for test/gbp-cli.test.ts.
// fetch is replaced before the tool loads, so nothing leaves the machine. Every request is written to
// the file in FAKE_GBP_LOG, and anything other than reading the listings or updating one is refused.
//
// The listings start out equal to the data. FAKE_GBP says how some of them differ:
//   { "van-kits": { "add": ["2027-01-02 closed"], "drop": ["2026-12-24"], "phone": "+1 604-555-0000", "fail": true } }
// "fail" makes the update of that listing answer with an error.

import { appendFileSync } from "node:fs";
import { toGbpHours, toGbpSpecialHours, type GbpLocation } from "../engine/adapters/businessProfile";
import { parseSpecialHours } from "../engine/hours";
import { absolute } from "../engine/jsonld";
import { liveLocations, paths } from "../engine/plan";
import { loadSite } from "../engine/site";

interface Difference {
  add?: string[];
  drop?: string[];
  phone?: string;
  fail?: boolean;
}

const differences = JSON.parse(process.env.FAKE_GBP ?? "{}") as Record<string, Difference>;
const log = process.env.FAKE_GBP_LOG ?? "";

const site = loadSite();
const listings: GbpLocation[] = liveLocations(site.dataset)
  .filter((l) => l.status !== "coming-soon")
  .map((l) => {
    const difference = differences[l.id] ?? {};
    const days = [...l.specialHours.filter((d) => !difference.drop?.includes(d.date)), ...parseSpecialHours((difference.add ?? []).join("; "))];
    return {
      name: `locations/${l.id}`,
      title: l.name,
      storeCode: l.id,
      phoneNumbers: { primaryPhone: difference.phone ?? l.phone },
      websiteUri: absolute(site, paths.location(l)),
      regularHours: { periods: toGbpHours(l.hours) },
      specialHours: { specialHourPeriods: toGbpSpecialHours(days.sort((a, b) => a.date.localeCompare(b.date))) },
      storefrontAddress: { regionCode: l.country, postalCode: l.postalCode, administrativeArea: l.region, locality: l.city, addressLines: [l.street, ...(l.unit ? [l.unit] : [])] },
    };
  });

const reply = (status: number, json: unknown) => ({ ok: status < 300, status, json: async () => json, text: async () => JSON.stringify(json) });

globalThis.fetch = (async (url: string, init?: { method?: string; body?: string }) => {
  const method = init?.method ?? "GET";
  if (log) appendFileSync(log, JSON.stringify({ method, url, body: init?.body ? JSON.parse(init.body) : undefined }) + "\n");
  if (method === "GET" && url.includes("/locations?readMask=")) return reply(200, { locations: listings });
  if (method === "PATCH") {
    const id = /\/locations\/([^?]+)\?/.exec(url)?.[1] ?? "";
    return differences[id]?.fail ? reply(500, { error: "stand-in failure" }) : reply(200, {});
  }
  throw new Error(`The stand-in refuses ${method} ${url}`);
}) as unknown as typeof fetch;

process.argv = [process.argv[0]!, "mlseo", ...process.argv.slice(2)];
await import("../cli/mlseo");
