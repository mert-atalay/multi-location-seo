import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv, toCsv } from "../engine/csv";
import { haversineKm } from "../engine/geo";
import { formatTime, hoursSchema, hoursSummary, parseHours, weekTable } from "../engine/hours";
import { displayPhone, normalizePhone } from "../engine/load";
import { jaccard, nearDuplicates, shingles } from "../engine/similarity";
import { clip, fill, hasPlaceholder, isIsoDate, slugify, wordCount } from "../engine/text";

test("csv: quoted commas, doubled quotes and line breaks survive a round trip", () => {
  const rows = [{ id: "a", note: 'He said "hi", then left.\nSecond line.' }, { id: "b", note: "" }];
  const parsed = parseCsv(toCsv(["id", "note"], rows));
  assert.deepEqual(parsed.rows.map((r) => r.values), rows);
  assert.equal(parsed.rows[1]!.line, 4, "line numbers account for the line break inside the quoted field");
});

test("csv: a byte order mark and blank lines are ignored, an unclosed quote is an error", () => {
  assert.equal(parseCsv("﻿id,name\n\n1,One\n\n").rows.length, 1);
  assert.throws(() => parseCsv('id\n"open'), /Unclosed quote/);
});

test("hours: ranges, lists, closed days and two intervals in a day", () => {
  const hours = parseHours("Mo-Fr 09:00-18:00; Sa 10:00-17:00; Su closed");
  assert.equal(hours.length, 6);
  assert.equal(weekTable(hours, "12h")[6]!.text, "Closed");
  assert.equal(weekTable(hours, "12h")[0]!.text, "9 am to 6 pm");
  const split = parseHours("Mo,We 08:00-12:00; Mo,We 13:00-17:30");
  assert.equal(weekTable(split, "24h")[0]!.text, "08:00 to 12:00 and 13:00 to 17:30");
});

test("hours: a range may wrap around the week", () => {
  assert.deepEqual(parseHours("Fr-Mo 10:00-16:00").map((h) => h.day), ["Mo", "Fr", "Sa", "Su"]);
});

test("hours: malformed text is rejected with a readable reason", () => {
  assert.throws(() => parseHours("Monday 9-5"), /unknown day/);
  assert.throws(() => parseHours("Mo 9:00-17:00"), /cannot read times/);
  assert.throws(() => parseHours("Mo 09:00-09:00"), /the same/);
  assert.throws(() => parseHours("Mo 09:00-12:00; Mo 09:00-17:00"), /two intervals/);
});

test("hours: the summary sentence and the schema group days with the same hours", () => {
  const hours = parseHours("Mo-Fr 09:00-18:00; Sa 10:00-17:00");
  assert.equal(hoursSummary(hours, "12h"), "Open Monday to Friday 9 am to 6 pm, Saturday 10 am to 5 pm.");
  const schema = hoursSchema(hours) as { dayOfWeek: string[]; opens: string }[];
  assert.equal(schema.length, 2);
  assert.equal(schema[0]!.dayOfWeek.length, 5);
  assert.equal(formatTime("12:30", "12h"), "12:30 pm");
  assert.equal(formatTime("00:00", "12h"), "12 am");
});

test("phone: common North American forms normalise to E.164", () => {
  assert.equal(normalizePhone("(604) 555-0142", "CA"), "+16045550142");
  assert.equal(normalizePhone("1-604-555-0142", "US"), "+16045550142");
  assert.equal(normalizePhone("+44 20 7946 0958", "GB"), "+442079460958");
  assert.equal(normalizePhone("020 7946 0958", "GB"), null, "a national number outside North America needs its country code");
  assert.equal(displayPhone("+16045550142"), "(604) 555-0142");
});

test("text helpers", () => {
  assert.equal(slugify("Québec City & Lévis"), "quebec-city-and-levis");
  assert.equal(wordCount("It's a two-part test."), 5);
  assert.equal(fill("{a} in {b}, {c}", { a: "X", b: "Y" }), "X in Y, {c}");
  assert.equal(clip("One sentence here. Another one follows it. A third.", 45), "One sentence here. Another one follows it.");
  assert.ok(clip("word ".repeat(60), 50).endsWith("…"));
  assert.ok(hasPlaceholder("Hours: [confirm with manager]"));
  assert.ok(hasPlaceholder("TBD"));
  assert.ok(!hasPlaceholder("Open late on Thursdays."));
  assert.ok(isIsoDate("2026-02-28"));
  assert.ok(!isIsoDate("2026-02-30"));
});

test("geo: Vancouver to Calgary is about 675 km", () => {
  const km = haversineKm({ lat: 49.2827, lng: -123.1207 }, { lat: 51.0447, lng: -114.0719 });
  assert.ok(km > 660 && km < 690, String(km));
});

test("similarity: a paragraph reused with the place name swapped is caught", () => {
  const template = (name: string, city: string) =>
    `Our ${name} shop in ${city} offers friendly service, expert mechanics and a wide range of bikes for every rider in ${city}. Visit ${name} today.`;
  const pairs = nearDuplicates(
    [
      { id: "a", text: template("Kitsilano", "Vancouver"), masks: ["Kitsilano", "Vancouver"] },
      { id: "b", text: template("Beltline", "Calgary"), masks: ["Beltline", "Calgary"] },
      { id: "c", text: "Suspension is rebuilt in house here, with a nitrogen rig and a clean bench, and the mechanics ride the north shore trails on Mondays.", masks: [] },
    ],
    0.5,
  );
  assert.equal(pairs.length, 1);
  assert.deepEqual([pairs[0]!.a, pairs[0]!.b], ["a", "b"]);
  assert.equal(pairs[0]!.score, 1);
  assert.equal(jaccard(shingles("one two three four"), shingles("five six seven eight")), 0);
});
