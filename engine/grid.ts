// Local rank grid. For one location and one search phrase, the same search is run from a
// grid of points around the location, and the location's position in the results is
// recorded at each point. It shows how far a location's visibility reaches, and who wins
// where it does not.
//
// A chain has a problem a single shop does not: its own locations compete with each
// other. Each cell therefore also records when a sister location ranks above the one
// being measured.

import { haversineKm, type Point } from "./geo";
import type { Location } from "./types";

export interface GridPoint extends Point {
  row: number;
  col: number;
}

/** A square grid centred on the location. Row 0 is the northern edge, column 0 the western. */
export function gridPoints(center: Point, size: number, spacingKm: number): GridPoint[] {
  const points: GridPoint[] = [];
  const half = (size - 1) / 2;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      const north = (half - row) * spacingKm;
      const east = (col - half) * spacingKm;
      const lat = center.lat + north / 110.574;
      const lng = center.lng + east / (111.32 * Math.cos((center.lat * Math.PI) / 180));
      points.push({ row, col, lat, lng });
    }
  }
  return points;
}

export interface RankedPlace {
  placeId?: string;
  name: string;
}

/** Something that can run a local search from a point and return the results in order. */
export interface GridProvider {
  id: string;
  label: string;
  /** How many results are looked at. A location below this counts as not found. */
  depth: number;
  search(keyword: string, point: Point): Promise<RankedPlace[]>;
}

export interface GridCell {
  /** 1-based position, or null when the location is not in the results looked at. */
  rank: number | null;
  /** The first result at this point, when it is not the location itself. */
  leader?: string;
  /** A sister location that ranks above this one here. */
  sister?: string;
}

export interface GridRun {
  locationId: string;
  locationName: string;
  keyword: string;
  size: number;
  spacingKm: number;
  depth: number;
  /** Row by row, north-west corner first. */
  cells: GridCell[];
}

/** Read one point's results from the point of view of one location. */
export function evaluate(results: RankedPlace[], targetPlaceId: string, sisters: Map<string, string>): GridCell {
  const index = results.findIndex((r) => r.placeId === targetPlaceId);
  const cell: GridCell = { rank: index >= 0 ? index + 1 : null };
  const first = results[0];
  if (first && first.placeId !== targetPlaceId) cell.leader = first.name;
  const above = index >= 0 ? results.slice(0, index) : results;
  const sister = above.find((r) => r.placeId !== undefined && r.placeId !== targetPlaceId && sisters.has(r.placeId));
  if (sister?.placeId) cell.sister = sisters.get(sister.placeId)!;
  return cell;
}

/** The place ids of every live location, so sister locations can be told from competitors. */
export function sisterMap(locations: Location[], idFor: (l: Location) => string | undefined, brandName: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const location of locations) {
    const id = idFor(location);
    if (id) map.set(id, `${brandName} ${location.name}`);
  }
  return map;
}

export async function runGrid(
  provider: GridProvider,
  location: Location,
  targetPlaceId: string,
  keyword: string,
  size: number,
  spacingKm: number,
  sisters: Map<string, string>,
  onPoint: () => void = () => {},
): Promise<GridRun> {
  const cells: GridCell[] = [];
  for (const point of gridPoints(location, size, spacingKm)) {
    cells.push(evaluate(await provider.search(keyword, point), targetPlaceId, sisters));
    onPoint();
  }
  return { locationId: location.id, locationName: location.name, keyword, size, spacingKm, depth: provider.depth, cells };
}

export interface GridSummary {
  points: number;
  found: number;
  top3: number;
  /** Share of points where the location is in the first three results, 0 to 1. */
  top3Share: number;
  /** Mean position, counting "not found" as one place below the depth looked at. */
  averageRank: number;
  /** Points where a sister location ranks above this one. */
  sisterWins: number;
}

export function summarize(run: GridRun): GridSummary {
  const points = run.cells.length;
  const found = run.cells.filter((c) => c.rank !== null).length;
  const top3 = run.cells.filter((c) => c.rank !== null && c.rank <= 3).length;
  const total = run.cells.reduce((sum, c) => sum + (c.rank ?? run.depth + 1), 0);
  return {
    points,
    found,
    top3,
    top3Share: points > 0 ? top3 / points : 0,
    averageRank: points > 0 ? total / points : 0,
    sisterWins: run.cells.filter((c) => c.sister !== undefined).length,
  };
}

/** Who holds first place most often across the grid, not counting the location itself. */
export function leaders(run: GridRun, limit = 3): { name: string; points: number }[] {
  const counts = new Map<string, number>();
  for (const cell of run.cells) if (cell.leader) counts.set(cell.leader, (counts.get(cell.leader) ?? 0) + 1);
  return [...counts.entries()]
    .map(([name, points]) => ({ name, points }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    .slice(0, limit);
}

export type GridHistory = Record<string, { date: string; averageRank: number; top3Share: number }>;

export const historyKey = (run: GridRun) => `${run.locationId}|${run.keyword}`;

/** Positive means the average position got better (a smaller number) since the last run. */
export function improvement(history: GridHistory, run: GridRun): number | null {
  const before = history[historyKey(run)];
  return before ? before.averageRank - summarize(run).averageRank : null;
}

// ---- reports ---------------------------------------------------------------

const cellText = (cell: GridCell, depth: number) => (cell.rank === null ? `${depth}+` : String(cell.rank));

export function gridMarkdown(runs: GridRun[], meta: { brand: string; provider: string; date: string; synthetic: boolean }, history: GridHistory = {}): string {
  const lines = [
    `# Local rank grid: ${meta.brand}`,
    "",
    `${meta.date}. Source: ${meta.provider}.${meta.synthetic ? " **These ranks are synthetic example data, made up so the report can be shown without an API key.**" : ""}`,
    "",
    "Each grid is centred on the location. North is up. A number is the location's position in the results for a search made from that point.",
    "",
    "| Location | Search | In top 3 | Found | Average position | Change | Behind a sister location |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const run of runs) {
    const s = summarize(run);
    const change = improvement(history, run);
    lines.push(
      `| ${run.locationName} | ${run.keyword} | ${Math.round(s.top3Share * 100)}% | ${s.found} of ${s.points} | ${s.averageRank.toFixed(1)} | ${change === null ? "first run" : change === 0 ? "none" : `${change > 0 ? "better" : "worse"} by ${Math.abs(change).toFixed(1)}`} | ${s.sisterWins} |`,
    );
  }
  lines.push("");
  for (const run of runs) {
    lines.push(`## ${run.locationName}: "${run.keyword}"`, "", "```");
    for (let row = 0; row < run.size; row++) {
      lines.push(run.cells.slice(row * run.size, (row + 1) * run.size).map((c) => cellText(c, run.depth).padStart(4)).join(""));
    }
    lines.push("```", "");
    const top = leaders(run);
    if (top.length > 0) lines.push(`First place elsewhere: ${top.map((l) => `${l.name} (${l.points} points)`).join(", ")}.`, "");
    const sisters = [...new Set(run.cells.map((c) => c.sister).filter((n): n is string => n !== undefined))];
    if (sisters.length > 0) lines.push(`Sister locations ranking above it at some points: ${sisters.join(", ")}.`, "");
  }
  return lines.join("\n");
}

const esc = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A single self-contained HTML page with coloured grids. */
export function gridHtml(runs: GridRun[], meta: { brand: string; provider: string; date: string; synthetic: boolean }, history: GridHistory = {}): string {
  const band = (cell: GridCell) => (cell.rank === null ? "none" : cell.rank <= 3 ? "top" : cell.rank <= 10 ? "mid" : "low");
  const cards = runs
    .map((run) => {
      const s = summarize(run);
      const change = improvement(history, run);
      const centre = Math.floor(run.cells.length / 2);
      const cells = run.cells
        .map((cell, index) => {
          const title = [cell.rank === null ? `Not in the first ${run.depth}` : `Position ${cell.rank}`, cell.leader ? `first place: ${cell.leader}` : "", cell.sister ? `behind ${cell.sister}` : ""].filter(Boolean).join("; ");
          return `<span class="${band(cell)}${index === centre && run.size % 2 === 1 ? " here" : ""}${cell.sister ? " sister" : ""}" title="${esc(title)}">${cellText(cell, run.depth)}</span>`;
        })
        .join("");
      const top = leaders(run);
      return `<section class="card">
  <h2>${esc(run.locationName)}</h2>
  <p class="kw">"${esc(run.keyword)}"</p>
  <div class="grid" style="--n:${run.size}" role="img" aria-label="Rank grid for ${esc(run.locationName)}">${cells}</div>
  <dl>
    <div><dt>In top 3</dt><dd>${Math.round(s.top3Share * 100)}%</dd></div>
    <div><dt>Found</dt><dd>${s.found} of ${s.points}</dd></div>
    <div><dt>Average position</dt><dd>${s.averageRank.toFixed(1)}</dd></div>
    <div><dt>Since last run</dt><dd>${change === null ? "first run" : change === 0 ? "no change" : `${change > 0 ? "better" : "worse"} by ${Math.abs(change).toFixed(1)}`}</dd></div>
    <div><dt>Behind a sister location</dt><dd>${s.sisterWins} points</dd></div>
  </dl>
  ${top.length > 0 ? `<p class="lead">First place elsewhere: ${top.map((l) => `${esc(l.name)} (${l.points})`).join(", ")}</p>` : ""}
</section>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Local rank grid: ${esc(meta.brand)}</title>
<style>
:root{--bg:#faf9f5;--ink:#1b1f1a;--muted:#5c6257;--line:#e2e0d6;--top:#1d5c43;--mid:#e9b949;--low:#d9783a;--none:#dcd9cf}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.5 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:72rem;margin:0 auto;padding:2rem 1.25rem 4rem}h1{font-size:1.9rem;margin:0 0 .4rem;letter-spacing:-.01em}
.meta{color:var(--muted);margin:0 0 .5rem;max-width:70ch}.warn{background:#fff4cf;border:1px solid #e9d27a;border-radius:8px;padding:.6rem .9rem;margin:1rem 0;max-width:70ch}
.legend{display:flex;flex-wrap:wrap;gap:1rem;margin:1.2rem 0 1.6rem;font-size:.9rem;color:var(--muted)}.legend i{display:inline-block;width:.9rem;height:.9rem;border-radius:3px;vertical-align:-2px;margin-right:.35rem}
.cards{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fill,minmax(19rem,1fr))}
.card{background:#fff;border:1px solid var(--line);border-radius:10px;padding:1.1rem 1.2rem}.card h2{font-size:1.1rem;margin:0}.kw{margin:.1rem 0 .9rem;color:var(--muted)}
.grid{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:4px}.grid span{aspect-ratio:1;display:grid;place-items:center;border-radius:6px;font-weight:650;font-size:.95rem;font-variant-numeric:tabular-nums}
.top{background:var(--top);color:#fff}.mid{background:var(--mid);color:#3b2c00}.low{background:var(--low);color:#fff}.none{background:var(--none);color:#55584f}
.here{outline:3px solid var(--ink);outline-offset:1px}.sister{box-shadow:inset 0 0 0 3px #6a4fc4}
dl{margin:1rem 0 0;font-size:.92rem}dl div{display:flex;justify-content:space-between;gap:1rem;padding:.3rem 0;border-top:1px solid var(--line)}dt{color:var(--muted)}dd{margin:0;font-weight:600}
.lead{font-size:.88rem;color:var(--muted);margin:.8rem 0 0}
</style></head><body><main>
<h1>Local rank grid: ${esc(meta.brand)}</h1>
<p class="meta">${esc(meta.date)}. Source: ${esc(meta.provider)}. Each grid is centred on the location, north is up, and each number is the location's position for a search made from that point.</p>
${meta.synthetic ? '<p class="warn"><strong>Synthetic example data.</strong> These ranks are made up so the report can be shown without an API key.</p>' : ""}
<p class="legend"><span><i style="background:var(--top)"></i>1 to 3</span><span><i style="background:var(--mid)"></i>4 to 10</span><span><i style="background:var(--low)"></i>11 or lower</span><span><i style="background:var(--none)"></i>Not found</span><span><i style="box-shadow:inset 0 0 0 3px #6a4fc4"></i>A sister location ranks higher</span><span><i style="outline:3px solid var(--ink)"></i>The location</span></p>
<div class="cards">
${cards}
</div></main></body></html>
`;
}

// ---- synthetic provider, for the demo only ---------------------------------

function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967295;
}

const DEMO_RIVALS = ["Spoke and Chain", "City Cycle Works", "Pedal Depot", "Two Wheel Garage", "Greenway Bikes", "Crank Brothers Repair", "The Bike Room", "Velo Corner"];

/**
 * Made-up but repeatable results, so the grid report can be tried without an API key.
 * A location is strongest at its own door and fades with distance; invented rivals and
 * the chain's other locations fill the rest of each result list.
 */
export function syntheticProvider(locations: Location[], brandName: string): GridProvider {
  return {
    id: "synthetic",
    label: "synthetic example data",
    depth: 20,
    async search(keyword, point) {
      const scored: { place: RankedPlace; score: number }[] = [];
      for (const location of locations) {
        const km = haversineKm(point, location);
        if (km > 25) continue;
        const strength = 4.6 + hash(`${location.id}|${keyword}`) * 4;
        scored.push({ place: { placeId: `demo:${location.id}`, name: `${brandName} ${location.name}` }, score: strength - km * 1.25 });
      }
      const cellKey = `${point.lat.toFixed(2)},${point.lng.toFixed(2)}`;
      DEMO_RIVALS.forEach((name, index) => {
        const reach = hash(`${name}|${keyword}|${Math.round(point.lat)}`) * 4.4;
        const local = hash(`${name}|${cellKey}`) * 3.6;
        scored.push({ place: { placeId: `demo:rival-${index}`, name }, score: reach + local });
      });
      for (let i = 0; i < 14; i++) scored.push({ place: { placeId: `demo:other-${i}`, name: `Other business ${i + 1}` }, score: hash(`o${i}|${cellKey}|${keyword}`) * 2.6 });
      return scored.sort((a, b) => b.score - a.score).slice(0, 20).map((s) => s.place);
    },
  };
}
