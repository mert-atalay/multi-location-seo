import { defineConfig } from "astro/config";
import mlseo from "./engine/integration";

// The engine writes canonical URLs, the sitemap, robots.txt and llms.txt itself, from
// `site.baseUrl` in mlseo.config.ts, so no sitemap integration is needed here.
export default defineConfig({
  output: "static",
  trailingSlash: "always",
  build: { format: "directory" },
  devToolbar: { enabled: false },
  compressHTML: true,
  integrations: [mlseo()],
});
