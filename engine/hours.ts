// Opening hours: one compact text format in the data, parsed once and reused for the
// visible table and for schema.org, so the two can never disagree.
//
//   Mo-Fr 09:00-18:00; Sa 10:00-17:00; Su closed
//   Mo,We,Fr 08:00-12:00; Mo,We,Fr 13:00-17:00      (two intervals on the same day)

import { isIsoDate } from "./text";
import type { HoursInterval, SpecialDay, Weekday } from "./types";

export const WEEK: Weekday[] = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export const DAY_NAME: Record<Weekday, string> = {
  Mo: "Monday",
  Tu: "Tuesday",
  We: "Wednesday",
  Th: "Thursday",
  Fr: "Friday",
  Sa: "Saturday",
  Su: "Sunday",
};

// 00:00 to 23:59, plus 24:00, which is only valid as a closing time.
const TIME = /^(?:(?:[01]\d|2[0-3]):[0-5]\d|24:00)$/;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** A range that ends at or before it starts runs past midnight, as in 22:00-02:00. */
export function isOvernight(interval: { opens: string; closes: string }): boolean {
  return minutes(interval.closes) <= minutes(interval.opens);
}

function expandDays(spec: string): Weekday[] {
  const days: Weekday[] = [];
  for (const part of spec.split(",")) {
    const [from, to, ...rest] = part.trim().split("-");
    if (rest.length > 0 || !from) throw new Error(`cannot read days "${part.trim()}"`);
    const start = WEEK.indexOf(from as Weekday);
    const end = to === undefined ? start : WEEK.indexOf(to as Weekday);
    if (start < 0 || end < 0) throw new Error(`unknown day in "${part.trim()}" (use Mo Tu We Th Fr Sa Su)`);
    // A range may wrap around the week: Fr-Mo is Friday to Monday.
    for (let i = start; ; i = (i + 1) % 7) {
      days.push(WEEK[i]!);
      if (i === end) break;
    }
  }
  return days;
}

/** Parse the hours text. Throws an Error with a readable message when the text is malformed. */
export function parseHours(text: string): HoursInterval[] {
  const intervals: HoursInterval[] = [];
  const closedDays = new Set<Weekday>();
  for (const raw of text.split(";")) {
    const segment = raw.trim();
    if (segment === "") continue;
    const match = /^(\S+)\s+(.+)$/.exec(segment);
    if (!match) throw new Error(`cannot read "${segment}" (expected "Mo-Fr 09:00-18:00")`);
    const days = expandDays(match[1]!);
    const range = match[2]!.trim().toLowerCase();
    if (range === "closed") {
      for (const day of days) closedDays.add(day);
      continue;
    }
    const [opens, rawCloses, ...rest] = range.split("-").map((t) => t.trim());
    if (rest.length > 0 || !opens || !rawCloses || !TIME.test(opens) || !TIME.test(rawCloses) || opens === "24:00") {
      throw new Error(`cannot read times "${match[2]}" (expected "09:00-18:00" or "closed")`);
    }
    // Midnight as a closing time is written 24:00, so "18:00-00:00" does not look like an overnight range.
    const closes = rawCloses === "00:00" ? "24:00" : rawCloses;
    if (opens === closes) throw new Error(`opening and closing time are the same in "${segment}"`);
    for (const day of days) intervals.push({ day, opens, closes });
  }
  for (const interval of intervals) {
    if (closedDays.has(interval.day)) throw new Error(`${DAY_NAME[interval.day]} is given both as closed and with opening times`);
  }
  intervals.sort((a, b) => WEEK.indexOf(a.day) - WEEK.indexOf(b.day) || a.opens.localeCompare(b.opens));
  for (let i = 1; i < intervals.length; i++) {
    const before = intervals[i - 1]!;
    const current = intervals[i]!;
    if (before.day !== current.day) continue;
    if (before.opens === current.opens) throw new Error(`${DAY_NAME[current.day]} has two intervals starting at ${current.opens}`);
    const beforeEnd = isOvernight(before) ? 24 * 60 : minutes(before.closes);
    if (minutes(current.opens) < beforeEnd) throw new Error(`${DAY_NAME[current.day]} has overlapping intervals (${before.opens}-${before.closes} and ${current.opens}-${current.closes})`);
  }
  return intervals;
}

export function formatTime(time: string, format: "12h" | "24h"): string {
  if (format === "24h") return time;
  const [h, m] = time.split(":").map(Number) as [number, number];
  const suffix = h % 24 < 12 ? "am" : "pm";
  const hour = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${hour} ${suffix}` : `${hour}:${String(m).padStart(2, "0")} ${suffix}`;
}

export interface DayHours {
  day: Weekday;
  name: string;
  /** Empty when closed. */
  intervals: { opens: string; closes: string }[];
  text: string;
}

/** One entry per weekday, Monday first, ready for a table. */
export function weekTable(hours: HoursInterval[], format: "12h" | "24h"): DayHours[] {
  return WEEK.map((day) => {
    const intervals = hours.filter((h) => h.day === day).map(({ opens, closes }) => ({ opens, closes }));
    const text =
      intervals.length === 0
        ? "Closed"
        : intervals.map((i) => (i.opens === "00:00" && i.closes === "24:00" ? "24 hours" : `${formatTime(i.opens, format)} to ${formatTime(i.closes, format)}`)).join(" and ");
    return { day, name: DAY_NAME[day], intervals, text };
  });
}

/** "Open Monday to Friday 9 am to 6 pm, Saturday 10 am to 5 pm." Used in meta descriptions. */
export function hoursSummary(hours: HoursInterval[], format: "12h" | "24h"): string {
  const table = weekTable(hours, format).filter((d) => d.intervals.length > 0);
  if (table.length === 0) return "";
  const groups: { first: DayHours; last: DayHours }[] = [];
  for (const day of table) {
    const group = groups[groups.length - 1];
    const adjacent = group && WEEK.indexOf(day.day) === WEEK.indexOf(group.last.day) + 1;
    if (group && adjacent && group.last.text === day.text) group.last = day;
    else groups.push({ first: day, last: day });
  }
  const parts = groups.map((g) =>
    g.first === g.last ? `${g.first.name} ${g.first.text}` : `${g.first.name} to ${g.last.name} ${g.first.text}`,
  );
  return `Open ${parts.join(", ")}.`;
}

const SCHEMA_DAY: Record<Weekday, string> = {
  Mo: "https://schema.org/Monday",
  Tu: "https://schema.org/Tuesday",
  We: "https://schema.org/Wednesday",
  Th: "https://schema.org/Thursday",
  Fr: "https://schema.org/Friday",
  Sa: "https://schema.org/Saturday",
  Su: "https://schema.org/Sunday",
};

/** schema.org OpeningHoursSpecification, with days that share the same hours grouped together. */
export function hoursSchema(hours: HoursInterval[]): object[] {
  const groups = new Map<string, Weekday[]>();
  for (const { day, opens, closes } of hours) {
    const key = `${opens}|${closes}`;
    groups.set(key, [...(groups.get(key) ?? []), day]);
  }
  return [...groups.entries()].map(([key, days]) => {
    const [opens, closes] = key.split("|");
    return {
      "@type": "OpeningHoursSpecification",
      dayOfWeek: days.map((d) => SCHEMA_DAY[d]),
      opens,
      closes,
    };
  });
}

/**
 * Parse special hours: one entry per date, separated by semicolons.
 *
 *   2026-12-24 09:00-15:00; 2026-12-25 closed; 2027-01-01 closed
 */
export function parseSpecialHours(text: string): SpecialDay[] {
  const days: SpecialDay[] = [];
  for (const raw of text.split(";")) {
    const segment = raw.trim();
    if (segment === "") continue;
    const match = /^(\S+)\s+(.+)$/.exec(segment);
    if (!match || !isIsoDate(match[1]!)) {
      throw new Error(`cannot read "${segment}" (expected "2026-12-25 closed" or "2026-12-24 09:00-15:00")`);
    }
    const date = match[1]!;
    const range = match[2]!.trim().toLowerCase();
    if (days.some((d) => d.date === date)) throw new Error(`${date} is listed twice`);
    if (range === "closed") {
      days.push({ date, closed: true });
      continue;
    }
    const [opens, rawCloses, ...rest] = range.split("-").map((t) => t.trim());
    const closes = rawCloses === "00:00" ? "24:00" : rawCloses;
    if (rest.length > 0 || !opens || !closes || !TIME.test(opens) || !TIME.test(closes) || opens === "24:00" || opens === closes) {
      throw new Error(`cannot read times "${match[2]}" for ${date} (expected "09:00-15:00" or "closed")`);
    }
    days.push({ date, closed: false, opens, closes });
  }
  return days.sort((a, b) => a.date.localeCompare(b.date));
}

/** How many upcoming special days a page shows. The structured data states the same ones. */
export const SHOWN_SPECIAL_DAYS = 12;

/** Special days that have not passed yet, soonest first, optionally only the first few. */
export function upcomingSpecialHours(days: SpecialDay[], today: string, limit = Infinity): SpecialDay[] {
  return days.filter((d) => d.date >= today).slice(0, limit);
}

export function specialDayText(day: SpecialDay, format: "12h" | "24h"): string {
  return day.closed ? "Closed" : `${formatTime(day.opens!, format)} to ${formatTime(day.closes!, format)}`;
}

/**
 * schema.org specialOpeningHoursSpecification. A closed day is written with opens and
 * closes both at 00:00, which is the form Google documents for "closed all day".
 */
export function specialHoursSchema(days: SpecialDay[]): object[] {
  return days.map((day) => ({
    "@type": "OpeningHoursSpecification",
    validFrom: day.date,
    validThrough: day.date,
    opens: day.closed ? "00:00" : day.opens,
    closes: day.closed ? "00:00" : day.closes,
  }));
}
