import "./engine/env";
import { defineConfig } from "./engine/config";

// Everything you can change is listed, with its default, in engine/config.ts.
// Options you leave out keep their default.
export default defineConfig({
  site: {
    // Your public origin. In CI you can set SITE_URL instead of editing this file.
    baseUrl: process.env.SITE_URL || "https://northbound.example",
    locale: "en-CA",
    // The time zone your locations keep. "Today" is worked out in it, which decides when
    // holiday hours and announcements stop being shown. Empty uses this computer's zone.
    timeZone: "America/Vancouver",
  },

  // Remote copies of your data files. `npm run mlseo pull` downloads them into data/
  // so every change to a fact shows up as a reviewable diff before it is published.
  // A Google Sheet tab works: File > Share > Publish to web > CSV.
  sources: {
    // "locations.csv": "https://docs.google.com/spreadsheets/d/e/<id>/pub?gid=0&single=true&output=csv",
  },

  // The searches the rank grid runs around each location: `npm run grid`.
  // grid: { keywords: ["bike shop", "bike repair"], size: 5, spacingKm: 1.5 },

  // AI search. `training: "disallow"` turns away crawlers that collect training text and
  // leaves AI search crawlers alone. See docs/ai-search.md.
  // ai: { training: "disallow", contentSignal: "search=yes, ai-input=yes, ai-train=no" },

  // The questions `npm run answers` puts to AI assistants near each location, and which assistants.
  // answers: { engines: ["openai"], prompts: ["Which {category} would you recommend in {area}?"], runs: 3 },

  // If your location pages live on another system, where they are: `npm run mlseo live`.
  // live: { locationUrl: "https://www.example.com/locations/{slug}/" },
});
