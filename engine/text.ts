// Small text helpers shared by the checks and the page templates.

// Letters that Unicode decomposition does not reduce to a base letter.
const TRANSLITERATE: Record<string, string> = { ł: "l", Ł: "l", ø: "o", Ø: "o", ß: "ss", ı: "i", æ: "ae", Æ: "ae", œ: "oe", Œ: "oe", đ: "d", Đ: "d", þ: "th", Þ: "th", ð: "d", Ð: "d" };

/** A URL-safe form of a name. Returns "" when the name has no Latin letters or digits at all. */
export function slugify(value: string): string {
  return value
    .replace(/[łŁøØßıæÆœŒđĐþÞðÐ]/g, (ch) => TRANSLITERATE[ch] ?? ch)
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/**
 * The words of a text, lower-cased. Word boundaries come from Unicode rules, so languages
 * written without spaces, such as Japanese or Thai, are counted properly.
 */
export function words(value: string): string[] {
  const out: string[] = [];
  for (const part of segmenter.segment(value.toLowerCase())) if (part.isWordLike) out.push(part.segment);
  return out;
}

export function wordCount(value: string): number {
  return words(value).length;
}

/** Replace {tokens} with values. Unknown tokens are left in place so the gate can report them. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template
    .replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole))
    .replace(/\s+/g, " ")
    .trim();
}

export function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** "A", "A and B", "A, B and C". */
export function listPhrase(items: string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/**
 * Shorten text to `max` characters. Whole sentences are kept when at least one fits;
 * otherwise the text is cut at a word boundary and given an ellipsis.
 */
export function clip(value: string, max: number): string {
  if (value.length <= max) return value;
  const sentences = value.split(/(?<=[.!?])\s+/);
  let kept = "";
  for (const sentence of sentences) {
    const next = kept ? `${kept} ${sentence}` : sentence;
    if (next.length > max) break;
    kept = next;
  }
  if (kept.length >= max * 0.4) return kept;
  const cut = value.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.]+$/, "")}…`;
}

// Upper-case only, so the Spanish word "todo" and the like are not mistaken for a note to self.
const SHOUTED = /\b(TBD|TODO|TBC|XXX+)\b/;
const FILLER = /lorem ipsum|\{\w+\}|\[[^\]]*\b(confirm|insert|add|fill|update|todo|tbd|tbc|placeholder|xx+)\b[^\]]*\]/i;

/** True when text still contains filler such as "TBD", "[confirm hours]" or an unfilled {token}. */
export function hasPlaceholder(value: string): boolean {
  return SHOUTED.test(value) || FILLER.test(value);
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: string): boolean {
  if (!ISO_DATE.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** The calendar day before an ISO date, across month and year ends. Anything that is not an ISO date is returned unchanged. */
export function dayBefore(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  return new Date(Date.parse(`${iso}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
}

export function daysBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

export function formatDate(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(
    new Date(`${iso}T00:00:00Z`),
  );
}

const PLATFORMS: [RegExp, string][] = [
  [/(^|\.)maps\.apple\.com$/, "Apple Maps"],
  [/(^|\.)bing\.com$/, "Bing"],
  [/(^|\.)yelp\.[a-z.]+$/, "Yelp"],
  [/(^|\.)facebook\.com$/, "Facebook"],
  [/(^|\.)instagram\.com$/, "Instagram"],
  [/(^|\.)linkedin\.com$/, "LinkedIn"],
  [/(^|\.)youtube\.com$/, "YouTube"],
  [/(^|\.)tiktok\.com$/, "TikTok"],
  [/(^|\.)(x|twitter)\.com$/, "X"],
  [/(^|\.)tripadvisor\.[a-z.]+$/, "Tripadvisor"],
  [/(^|\.)foursquare\.com$/, "Foursquare"],
  [/(^|\.)nextdoor\.[a-z.]+$/, "Nextdoor"],
  [/(^|\.)bbb\.org$/, "Better Business Bureau"],
  [/(^|\.)wikipedia\.org$/, "Wikipedia"],
  [/(^|\.)wikidata\.org$/, "Wikidata"],
  [/(^|\.)google\.[a-z.]+$/, "Google"],
];

/** A readable name for a profile link: "Yelp" for a yelp.com URL, the host name otherwise. */
export function profileLabel(url: string): string {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return url;
  }
  return PLATFORMS.find(([pattern]) => pattern.test(host))?.[1] ?? host.replace(/^www\./, "");
}

const STREET_WORDS: Record<string, string> = {
  street: "st", avenue: "ave", av: "ave", road: "rd", boulevard: "blvd", drive: "dr", lane: "ln", court: "ct", place: "pl",
  highway: "hwy", parkway: "pkwy", square: "sq", terrace: "ter", crescent: "cres", suite: "ste", north: "n", south: "s", east: "e", west: "w",
  northeast: "ne", northwest: "nw", southeast: "se", southwest: "sw", saint: "st", mount: "mt",
};

/**
 * Text reduced to lower-case words for comparing names and addresses however they are
 * written: accents and apostrophes dropped, "&" read as "and", "Street" equal to "St.".
 */
export function matchWords(value: string): string[] {
  return value
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['\u2019]/g, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
    .map((word) => STREET_WORDS[word] ?? word);
}

/** Position of the word sequence `needle` in `haystack`, at or after `from`. -1 when absent. */
export function findWords(haystack: string[], needle: string[], from = 0): number {
  if (needle.length === 0) return -1;
  for (let i = from; i + needle.length <= haystack.length; i++) {
    if (needle.every((word, offset) => haystack[i + offset] === word)) return i;
  }
  return -1;
}
