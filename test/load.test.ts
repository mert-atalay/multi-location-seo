import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import config from "../mlseo.config";
import { LOCATION_COLUMNS } from "../engine/columns";
import { toCsv } from "../engine/csv";
import { loadDataset, resolveDataDir } from "../engine/load";
import { assemble, resolveToday } from "../engine/site";

function dataDir(locations: Record<string, string>[], extra: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "mlseo-"));
  writeFileSync(join(dir, "brand.json"), JSON.stringify({ name: "Testco", schemaType: "Store", category: "shop", tagline: "t", description: "d" }));
  writeFileSync(join(dir, "locations.csv"), toCsv(LOCATION_COLUMNS, locations));
  for (const [name, content] of Object.entries(extra)) writeFileSync(join(dir, name), content);
  return dir;
}

const good = {
  id: "a", name: "Alpha", status: "open", street: "1 Main St", city: "Springfield", region: "BC", postal_code: "V1V 1V1", country: "CA",
  lat: "49.1", lng: "-123.1", phone: "(604) 555-0100", hours: "Mo-Fr 09:00-17:00", local_intro: "x", verified_on: "2026-11-01", review_by: "2027-05-01",
};

test("load: a good row is typed, with the slug derived and the phone normalised", () => {
  const { dataset, findings } = loadDataset(dataDir([good]));
  assert.deepEqual(findings, []);
  const location = dataset.locations[0]!;
  assert.equal(location.slug, "springfield-alpha");
  assert.equal(location.phone, "+16045550100");
  assert.equal(location.hours.length, 5);
  assert.equal(location.row, 2);
});

test("load: a bad row is reported with its row number and kept out of the site", () => {
  const rows = [
    good,
    { ...good, id: "b", name: "Beta", phone: "555-0100", lat: "0", lng: "0", hours: "Mon 9-5", review_by: "01/05/2027" },
    { ...good, id: "a", name: "Gamma" },
    { ...good, id: "d", name: "Delta", local_intro: "Hours [confirm with manager]", street: "2 Main St", phone: "+16045550104" },
  ];
  const { dataset, findings } = loadDataset(dataDir(rows));
  assert.deepEqual(dataset.locations.map((l) => l.id), ["a"]);
  const at = (row: number) => findings.filter((f) => f.where.includes(`row ${row}`)).map((f) => f.code);
  assert.deepEqual(at(3).sort(), ["data/bad-coordinates", "data/bad-date", "data/bad-hours", "data/bad-phone"]);
  assert.deepEqual(at(4), ["data/duplicate-id"]);
  assert.deepEqual(at(5), ["content/placeholder"]);
});

test("load: shared phone numbers, far-apart coordinates and closed rows without a redirect are flagged", () => {
  const rows = [
    good,
    { ...good, id: "b", name: "Beta", street: "9 Far Rd", lat: "51.0", lng: "-114.0" },
    { ...good, id: "c", name: "Gone", street: "3 Old Rd", status: "closed", phone: "+16045550103" },
    { ...good, id: "e", name: "Moved", street: "4 Old Rd", status: "closed", phone: "+16045550105", redirect_to: "nowhere" },
  ];
  const codes = loadDataset(dataDir(rows)).findings.map((f) => `${f.severity} ${f.code}`);
  assert.ok(codes.includes("warning data/duplicate-phone"));
  assert.ok(codes.includes("warning data/coordinates-far"));
  assert.ok(codes.includes("warning data/closed-without-redirect"));
  assert.ok(codes.includes("error data/bad-redirect"));
});

test("load: offerings and FAQs must point at rows that exist", () => {
  const dir = dataDir([good], {
    "services.csv": "id,name,summary,description\nfix,Repairs,Short summary.,A description.\n",
    "offerings.csv": "location_id,service_id,price_from,local_note\na,fix,85,\na,nope,,\nzz,fix,,\na,fix,,\na,fix,abc,\n",
    "faqs.csv": "scope,question,answer\nbrand,Open Sundays?,No.\nservice:nope,Q?,A.\nlocation:a,Parking?,\n",
  });
  const { dataset, findings } = loadDataset(dir);
  assert.equal(dataset.offerings.length, 1);
  assert.equal(dataset.offerings[0]!.priceFrom, 85);
  assert.equal(dataset.faqs.length, 1);
  assert.equal(findings.filter((f) => f.code === "data/unknown-reference").length, 3);
  assert.ok(findings.some((f) => f.code === "data/duplicate-id" && f.where.includes("offerings")));
});

test("load: JSON files work in place of CSV", () => {
  const dir = mkdtempSync(join(tmpdir(), "mlseo-"));
  writeFileSync(join(dir, "brand.json"), JSON.stringify({ name: "Testco", schemaType: "Store", category: "shop", tagline: "t", description: "d" }));
  writeFileSync(join(dir, "locations.json"), JSON.stringify([{ ...good, lat: 49.1, lng: -123.1 }]));
  const { dataset, findings } = loadDataset(dir);
  assert.deepEqual(findings, []);
  assert.equal(dataset.locations[0]!.lat, 49.1);
});

test("demo: the bundled example passes its own checks", () => {
  const { dataset, findings } = loadDataset(resolveDataDir({ ...config, dataDir: "examples/northbound" }));
  const site = assemble(dataset, config, resolveToday(dataset, {}), findings);
  assert.equal(site.today, "2026-11-28", "the demo date is frozen");
  assert.deepEqual(site.findings.filter((f) => f.severity === "error"), []);
  assert.equal(site.dataset.locations.length, 14);
  assert.ok(site.pages.length >= 40);
  assert.equal(site.pages.filter((p) => !p.index).length, 1, "only the unopened shop is held");
});
