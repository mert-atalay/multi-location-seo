import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

// The real `gbp` command, run in a child process against stand-in listings (test/fake-gbp.ts).
// Nothing reaches the network: the stand-in answers every request and refuses anything unexpected.
// The bundled demo is the data; its date is fixed at 2026-11-28.

const repo = resolve(import.meta.dirname, "..");
const work = mkdtempSync(join(tmpdir(), "mlseo-gbp-"));
// The child runs in an empty folder that only links to the demo data, so it finds no .env and writes its report there.
symlinkSync(join(repo, "examples"), join(work, "examples"), "junction");
after(() => rmSync(work, { recursive: true, force: true }));

interface Request {
  method: string;
  url: string;
  body?: { specialHours?: { specialHourPeriods: { startDate: { year: number; month: number; day: number } }[] } };
}

let runs = 0;
function gbp(listings: Record<string, object>, ...args: string[]) {
  const log = join(work, `requests-${runs++}.jsonl`);
  const report = join(work, "reports", "gbp-sync.md");
  rmSync(report, { force: true });
  const env: NodeJS.ProcessEnv = { ...process.env, FAKE_GBP: JSON.stringify(listings), FAKE_GBP_LOG: log, GBP_ACCOUNT: "accounts/1", GBP_ACCESS_TOKEN: "stand-in", MLSEO_TODAY: "2026-11-28" };
  for (const name of ["GBP_CLIENT_ID", "GBP_CLIENT_SECRET", "GBP_REFRESH_TOKEN"]) delete env[name];
  const run = spawnSync(process.execPath, [join(repo, "node_modules/tsx/dist/cli.mjs"), join(repo, "test/fake-gbp.ts"), "gbp", ...args], { cwd: work, env, encoding: "utf8" });
  const requests = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line) as Request) : [];
  return {
    status: run.status,
    out: `${run.stdout}${run.stderr}`,
    requests,
    patches: requests.filter((r) => r.method === "PATCH"),
    report: existsSync(report) ? readFileSync(report, "utf8") : "",
  };
}
const target = (r: Request) => r.url.replace(/^.*\/v1\//, "");
const sentDates = (r: Request) => r.body!.specialHours!.specialHourPeriods.map(({ startDate: d }) => `${d.year}-${String(d.month).padStart(2, "0")}-${String(d.day).padStart(2, "0")}`);

// Two listings, each with a closure the data does not have.
const extra = { "van-kits": { add: ["2027-01-02 closed"] }, "van-mtp": { add: ["2027-01-03 closed"] } };

test("gbp apply: a removal goes only to the location and date approved, and a new one since the review holds it", () => {
  const preview = gbp(extra, "apply", "--only", "special-hours");
  assert.equal(preview.status, 0, preview.out);
  assert.equal(preview.patches.length, 0);
  assert.match(preview.out, /would be removed from the listing: 2027-01-02 closed\n.*held back: the update would remove 2027-01-02/);
  assert.match(preview.report, /--location van-kits --allow-removals van-kits=2027-01-02`/);

  const unapproved = gbp(extra, "apply", "--yes", "--only", "special-hours");
  assert.equal(unapproved.status, 2, "a confirmed apply that held something back");
  assert.equal(unapproved.patches.length, 0);
  assert.match(unapproved.out, /12 matched, 2 requested, 0 submitted, 2 held back/);

  const approved = gbp(extra, "apply", "--yes", "--only", "special-hours", "--allow-removals", "van-kits=2027-01-02");
  assert.equal(approved.status, 2, "van-mtp is still held back");
  assert.deepEqual(approved.patches.map(target), ["locations/van-kits?updateMask=specialHours"]);
  assert.deepEqual(sentDates(approved.patches[0]!), ["2026-12-24", "2026-12-25", "2026-12-26", "2027-01-01"], "the data's days, so only 2027-01-02 leaves the listing");
  assert.match(approved.out, /12 matched, 2 requested, 1 submitted, 1 held back/);

  // Between the review and the apply, a third closure appears on the same listing.
  const moved = gbp({ ...extra, "van-kits": { add: ["2027-01-02 closed", "2027-01-04 closed"] } }, "apply", "--yes", "--only", "special-hours", "--allow-removals", "van-kits=2027-01-02");
  assert.equal(moved.status, 2);
  assert.equal(moved.patches.length, 0);
  assert.match(moved.report, /the days to remove changed since the review \(approved 2027-01-02, now 2027-01-02 and 2027-01-04\)/);
});

test("gbp: --location narrows the run, and an option gbp would ignore stops it before anything is read", () => {
  const one = gbp(extra, "apply", "--yes", "--only", "special-hours", "--location", "van-kits", "--allow-removals", "van-kits=2027-01-02");
  assert.equal(one.status, 0, "everything requested in this run was submitted");
  assert.deepEqual(one.patches.map(target), ["locations/van-kits?updateMask=specialHours"]);
  assert.doesNotMatch(one.report, /van-mtp/);

  const refused = [
    ["apply", "--yes", "--locaton", "van-kits"],
    ["apply", "--yes", "--only", "special_hours"],
    ["apply", "--yes", "--yes"],
    ["diff", "--yes"],
    ["diff", "--allow-removals", "van-kits=2027-01-02"],
    ["apply", "--yes", "--allow-removals", "van-kits=2027-01-02"],
    ["apply", "--only", "special-hours", "--allow-removals", "van-kits"],
    ["apply", "--location"],
    ["apply", "--location", "nowhere"],
    ["aply"],
  ];
  for (const args of refused) {
    const run = gbp(extra, ...args);
    assert.equal(run.status, 1, args.join(" "));
    assert.equal(run.requests.length, 0, `${args.join(" ")}: nothing was read`);
  }

  const elsewhere = gbp(extra, "apply", "--yes", "--only", "special-hours", "--location", "van-kits", "--allow-removals", "van-kits=2027-01-02,van-mtp=2027-01-03");
  assert.equal(elsewhere.status, 1);
  assert.equal(elsewhere.patches.length, 0, "nothing is sent, not even the approval that was in scope");
  assert.match(elsewhere.out, /van-mtp is not matched to a listing in this run/);
});

test("gbp apply: updates without removals go out in bulk, and the exit code tells full, held and failed runs apart", () => {
  const added = { "van-kits": { drop: ["2026-12-24"] }, "van-mtp": { drop: ["2026-12-24"], phone: "+1 604-555-0000" } };
  const full = gbp(added, "apply", "--yes", "--only", "phone,special-hours");
  assert.equal(full.status, 0, full.out);
  assert.deepEqual(full.patches.map(target), ["locations/van-kits?updateMask=specialHours", "locations/van-mtp?updateMask=phoneNumbers%2CspecialHours"]);
  assert.match(full.out, /12 matched, 2 requested, 2 submitted, 0 held back/);
  assert.doesNotMatch(full.out + full.report, /updated|changed on Google/i);

  const failing = gbp({ ...added, "van-kits": { drop: ["2026-12-24"], fail: true } }, "apply", "--yes", "--only", "phone,special-hours");
  assert.equal(failing.status, 1);
  assert.equal(failing.patches.length, 1, "sending stops at the first failure");
  assert.match(failing.report, /## Stopped/);
  assert.match(failing.report, /not sent: an earlier update failed/);
});
