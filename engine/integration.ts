// Astro integration. It makes a plain `astro build` safe: the data is checked before the
// build starts, and the sitemap, robots.txt, llms.txt and redirects are written when it ends.

import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import type { AstroIntegration } from "astro";
import { KEY_PATTERN } from "./adapters/indexnow";
import { llmsFullTxt, markdownFiles } from "./answer";
import { llmsTxt, redirectsFile, robotsTxt, sitemapFiles } from "./output";
import { errorCount, loadSite } from "./site";

export default function mlseo(): AstroIntegration {
  return {
    name: "mlseo",
    hooks: {
      "astro:build:start": () => {
        const site = loadSite({ fresh: true });
        const errors = errorCount(site.findings);
        if (errors > 0) {
          const first = site.findings.filter((f) => f.severity === "error").slice(0, 5);
          throw new Error(
            `The data has ${errors} error${errors === 1 ? "" : "s"}, so nothing was built. Run \`npm run check\` for the full list.\n` +
              first.map((f) => `  ${f.code}  ${f.where}: ${f.message}`).join("\n"),
          );
        }
      },
      "astro:build:done": ({ dir, logger }) => {
        const site = loadSite();
        const out = fileURLToPath(dir);
        const files = sitemapFiles(site);
        for (const file of files) writeFileSync(join(out, file.path), file.body);
        writeFileSync(join(out, "robots.txt"), robotsTxt(site));
        writeFileSync(join(out, "llms.txt"), llmsTxt(site));
        const markdown = markdownFiles(site);
        for (const file of markdown) {
          mkdirSync(dirname(join(out, file.path)), { recursive: true });
          writeFileSync(join(out, file.path), file.body);
        }
        if (site.config.ai.markdown) writeFileSync(join(out, "llms-full.txt"), llmsFullTxt(site));
        if (site.redirects.length > 0) writeFileSync(join(out, "_redirects"), redirectsFile(site.redirects));
        const key = process.env.INDEXNOW_KEY;
        if (key && KEY_PATTERN.test(key)) writeFileSync(join(out, `${key}.txt`), key);
        logger.info(`wrote ${files.length} sitemap file${files.length === 1 ? "" : "s"}, robots.txt, llms.txt and ${markdown.length} Markdown copies`);
      },
    },
  };
}
