import { defineConfig } from "./engine/config";

// Everything you can change is listed, with its default, in engine/config.ts.
// Options you leave out keep their default.
export default defineConfig({
  site: {
    // Your public origin. In CI you can set SITE_URL instead of editing this file.
    baseUrl: process.env.SITE_URL ?? "https://northbound.example",
    locale: "en-CA",
  },

  // Remote copies of your data files. `npm run mlseo pull` downloads them into data/
  // so every change to a fact shows up as a reviewable diff before it is published.
  // A Google Sheet tab works: File > Share > Publish to web > CSV.
  sources: {
    // "locations.csv": "https://docs.google.com/spreadsheets/d/e/<id>/pub?gid=0&single=true&output=csv",
  },
});
