// Near-duplicate detection for local text.
//
// The classic way programmatic pages go wrong is one paragraph reused for every
// location with only the place name swapped. To catch that, place names are masked
// before the texts are compared, so "our Kitsilano shop" and "our Beltline shop"
// look identical to the check.

import { words } from "./text";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Overlapping word n-grams of the text, with every mask phrase replaced by one neutral token. */
export function shingles(text: string, masks: string[] = [], size = 3): Set<string> {
  let masked = text;
  for (const mask of [...masks].filter((m) => m.trim().length > 1).sort((a, b) => b.length - a.length)) {
    masked = masked.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(mask.trim())}(?![\\p{L}\\p{N}])`, "giu"), " placename ");
  }
  const tokens = words(masked);
  const out = new Set<string>();
  for (let i = 0; i + size <= tokens.length; i++) out.add(tokens.slice(i, i + size).join(" "));
  return out;
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return shared / (a.size + b.size - shared);
}

export interface TextItem {
  id: string;
  text: string;
  /** Names to ignore when comparing: the location, its city, its neighbourhood. */
  masks: string[];
}

export interface DuplicatePair {
  a: string;
  b: string;
  /** 0 to 1. */
  score: number;
}

/** Every pair whose masked texts overlap at or above the threshold, most similar first. */
export function nearDuplicates(items: TextItem[], threshold: number): DuplicatePair[] {
  const sets = items.map((item) => ({ id: item.id, set: shingles(item.text, item.masks) }));
  const pairs: DuplicatePair[] = [];
  for (let i = 0; i < sets.length; i++) {
    for (let j = i + 1; j < sets.length; j++) {
      const score = jaccard(sets[i]!.set, sets[j]!.set);
      if (score >= threshold) pairs.push({ a: sets[i]!.id, b: sets[j]!.id, score });
    }
  }
  return pairs.sort((x, y) => y.score - x.score);
}
