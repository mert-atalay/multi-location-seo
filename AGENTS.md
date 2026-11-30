# Instructions for coding agents

This repository builds a website for a business with many physical locations from one data folder. Read this before changing anything.

## The rules

1. **Facts come from the data folder, and from people.** Never invent or guess an address, phone number, opening time, price, coordinate or local detail. If a fact is missing, ask the user.
2. **Do not weaken a check to make it pass.** Fix the data or the template. Changing a threshold or a policy is the user's decision.
3. **`verified_on` and `review_by` are statements about the real world.** Change them only when the user says the facts were confirmed.
4. **Reading is free, writing and spending are asked for.** `gbp apply --yes`, `indexnow` and any deploy change things outside this repository. `grid`, `listings` and `answers` cost money per request. Run them only when the user asks in the current conversation, and say how many requests a grid or answers run will make first (`--dry-run`).
5. **Secrets stay in `.env`.** Never print it, commit it, or ask the user to paste a key into the chat.
6. **Generated folders are not edited:** `dist/`, `reports/`, `.astro/`.

## Where things are

| Path | What it is |
| --- | --- |
| `data/` | The user's own data. Present only after `npm run mlseo init`. |
| `examples/northbound/` | The bundled demo, used when `data/` does not exist. Invented business. |
| `mlseo.config.ts` | Site address, time zone, thresholds, policies, grid and listing settings, title templates |
| `engine/` | Loading, checks, page plan, links, structured data, audit, rank grid, AI search (crawlers, answer paragraph, Markdown copies, answer check), live-site audit, MCP server, service adapters. No framework. |
| `src/` | Astro templates and components that render the plan |
| `cli/mlseo.ts` | The command-line tool |
| `cli/mcp.ts` | Starts the read-only MCP server (`npm run mcp`) |
| `test/` | Tests. `npm test` runs them without network access. |
| `docs/` | `data.md`, `how-it-works.md`, `local-seo.md`, `ai-search.md`, `existing-site.md`, `templates.md`, `adapters.md`, `deploy.md` |

`npm run mlseo where` prints the data folder in use.

## Commands

```sh
npm run check        # validate data, plan pages, check content and links
npm run plan         # what is built, held and skipped, and why
npm run build        # check, build, audit the built HTML
npm test             # unit tests
npm run typecheck
npm run mlseo help   # every command
```

After any change to data, config, engine or templates, run `npm run build` and confirm the audit reports 0 errors. After a change to `engine/`, also run `npm test` and `npm run typecheck`.

## Skills

Step-by-step instructions for the routine jobs are in `.claude/skills/`. Read the matching file before starting.

| Task | Skill |
| --- | --- |
| A location opens, moves, changes hours or closes | `mlseo-add-location` |
| A page is held as thin or as a copy; new local text is needed | `mlseo-write-local-content` |
| The check or the audit reports findings | `mlseo-fix-findings` |
| Website and Google Business Profile should agree | `mlseo-sync-listings` |
| Reading the local rank grid and deciding what to do | `mlseo-local-rank-review` |
| Whether AI assistants can reach, read and recommend the locations | `mlseo-ai-search-review` |
| Pages on an existing website should match the data | `mlseo-update-existing-site` |
| Publishing | `mlseo-release` |

## Changing the engine

- The answer paragraph (`locationAnswer`) is assembled from the row. Never hand-write or reword it on a page, and never add a claim to it.

- A new check needs a test that shows it firing and a line in the "Finding codes" tables of `docs/how-it-works.md`.
- Templates must take their links from `engine/links.ts` and their facts from the records, or the audit will fail. See `docs/templates.md`.
- Adapters take a `fetch` function as their first argument so tests can replace it. Tests must not reach the network.
