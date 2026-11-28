# multi-location-seo

Programmatic SEO for businesses with real locations. You keep one checked set of facts about your locations and services. The kit turns it into location pages, service pages, hubs, schema.org markup, internal links, a sitemap and Google Business Profile updates, and it refuses to publish pages that have nothing of their own to say.

It is a template repository: download it, replace the sample data with your own, add API keys for the services you want, and build.

![A generated location page: breadcrumbs, a dated notice, the local description, services with prices, and a box with address, phone and opening hours](docs/location-page.png)

*A page from the bundled demo. Northbound Cycle, its addresses and its phone numbers are invented.*

## Why another programmatic SEO tool

Most programmatic SEO generators multiply a list of cities by a list of keywords. That produces thousands of pages that differ by one word, which is what Google's spam policy on scaled content describes.

A business with 5, 50 or 500 real locations has a different problem. The pages are legitimate, but the facts drift: the website says one closing time, the Google listing says another, the schema markup a third. Half the "service in city" pages are the same paragraph with the name swapped. Nobody knows which pages are indexed.

This kit is built around that problem:

- **One source of facts.** Address, phone and hours are written once. The visible page, the schema.org markup and the Google Business Profile listing are all produced from that one row.
- **A page must earn its URL.** A service-at-location page is built only when that pair has its own local note. A city hub is built only when it lists at least two locations. Everything skipped is listed with the reason.
- **Held, not hidden.** A page that is thin, copied, overdue for review or not open yet is still built for visitors, but it is marked `noindex` and left out of the sitemap until the reason is fixed.
- **Facts have a review date.** Every location row says when its facts were last confirmed and when they must be confirmed again.
- **The build checks itself.** After the build, every page's HTML is compared with the plan: headings, canonicals, robots tags, structured data, internal links and the sitemap.

## Try the demo

You need Node 22 or newer.

```sh
git clone https://github.com/mert-atalay/multi-location-seo.git
cd multi-location-seo
npm install
npm run build
npm run preview
```

`npm run build` checks the sample data, builds 40 pages for an invented bike shop chain with 14 locations, and audits the result. No account or key is needed. The two reports it writes are committed here so you can read them first: [the pre-build check](docs/example-check.md) and [the build audit](docs/example-audit.md).

## Use it for your business

1. **Create your data folder.**

   ```sh
   npm run mlseo init
   ```

   This creates `data/` with a `brand.json` and empty CSV files. From then on the kit reads `data/` and ignores the demo.

2. **Fill in your locations.** Three ways, pick one:
   - Edit `data/locations.csv` in any spreadsheet program. Every column is explained in [docs/data.md](docs/data.md).
   - Keep the data in a Google Sheet, publish the tab as CSV, put the link under `sources` in `mlseo.config.ts`, and run `npm run mlseo pull`.
   - If your locations are already on Google Business Profile, run `npm run mlseo gbp import`. It writes the names, addresses, phone numbers, hours and place ids to a starter file. You add the local text.

3. **Check, then build.**

   ```sh
   npm run check
   npm run build
   ```

   `check` tells you what is wrong and how to fix it, row by row. `build` will not produce a site while there are errors.

4. **Set your address and deploy.** Put your domain in `mlseo.config.ts` or in `SITE_URL`, then deploy the `dist/` folder to any static host. See [docs/deploy.md](docs/deploy.md).

## What is in the box

### Commands

| Command | What it does |
| --- | --- |
| `npm run check` | Validates the data, plans the pages, checks content and links. Writes `reports/check.md`. |
| `npm run build` | Runs the check, builds the site, then audits the built HTML. Writes `reports/audit.md`. |
| `npm run plan` | Prints which pages are built, held and skipped, and why. |
| `npm run mlseo links` | Prints click depth and the least-linked pages. |
| `npm run mlseo init` | Creates an empty `data/` folder for your business. |
| `npm run mlseo pull` | Downloads your remote data files (for example a Google Sheet) into `data/`. |
| `npm run mlseo index-status` | Asks Google Search Console which pages are indexed and reports what changed. |
| `npm run mlseo indexnow` | Tells Bing and the other IndexNow search engines which URLs changed. |
| `npm run mlseo listings` | Compares each location with its public Google listing. Read only. |
| `npm run mlseo gbp diff` | Shows where your Business Profile listings differ from the data. |
| `npm run mlseo gbp apply -- --yes` | Pushes phone, website link and hours from the data to the listings. |
| `npm run mlseo gbp import` | Writes your existing listings to a starter locations file. |

### Page types

| Page | URL | Built when |
| --- | --- | --- |
| Home | `/` | Always |
| Location finder | `/locations/` | Always. Filter by text, or sort by distance in the browser. |
| Location | `/locations/<slug>/` | The location is not closed |
| Service at a location | `/locations/<slug>/<service>/` | The pair has its own local note of 40 words or more |
| Region hub | `/areas/<region>/` | The region has 2 or more locations |
| City hub | `/areas/<region>/<city>/` | The city has 2 or more locations |
| Services index | `/services/` | There is at least one service |
| Service | `/services/<service>/` | At least one live location offers it |

Closed locations get a redirect to the location you name, written to `dist/_redirects`.

### Components

Astro components in `src/`, all rendering from the engine's records:

| File | What it renders |
| --- | --- |
| `layouts/Base.astro` | Head tags, canonical, robots, JSON-LD, header, breadcrumbs, footer |
| `components/Visit.astro` | Address, phone, hours table, directions link, booking button, date the facts were confirmed |
| `components/LocationCard.astro` | One location in a list, with status and distance |
| `components/FaqList.astro` | Visible questions and answers (FAQ markup is written only for these) |
| `templates/*.astro` | One template per page type. Edit these to change the layout. |

### Connected services

Each one is optional and needs its own key in `.env`. Setup steps are in [docs/adapters.md](docs/adapters.md).

| Service | Used for | Writes anything? |
| --- | --- | --- |
| Google Sheets (published CSV) | Keeping the data where non-developers can edit it | No |
| Google Search Console, URL Inspection API | Index monitoring | No |
| IndexNow | Telling Bing, Yandex, Naver, Seznam and Yep what changed | Sends URLs |
| Google Places API (New) | Comparing your data with the public listing | No |
| Google Business Profile, Business Information API | Importing listings, and pushing phone, website link and hours | Only with `gbp apply --yes` |

### Agent skills

The repo carries instructions for coding agents, so an assistant such as Claude Code or Codex can run the routine jobs the right way. They live in `.claude/skills/` and are indexed in [AGENTS.md](AGENTS.md).

| Skill | Use it when |
| --- | --- |
| `mlseo-add-location` | A location opens, moves or closes |
| `mlseo-write-local-content` | A location or service page is held as thin or copied |
| `mlseo-fix-findings` | `npm run check` or the audit reports problems |
| `mlseo-sync-listings` | The website and Google Business Profile should agree |
| `mlseo-release` | You are about to publish |

## The checks

Before the build, on the data and the plan:

- Missing values, duplicate ids and slugs, malformed phone numbers, hours, dates and coordinates
- Two live locations sharing a phone number or an address
- Coordinates that put a location far from others in the same city
- Placeholder text such as "TBD" or "[confirm hours]"
- Local text that is too short, or that copies another location once place names are ignored
- Facts past their review date, and announcements past their end date
- Duplicate titles and URLs, titles and descriptions outside the length you set
- Pages nobody links to, pages too many clicks from the home page

After the build, on the HTML:

- Exactly one `h1`, and it matches the plan
- Title, meta description, canonical and robots tag match the plan
- Structured data is valid JSON, and its name, address, phone and FAQ questions are visible on the page
- No opening hours marked up for a location that is not open
- No broken internal links, and every planned link is present
- The sitemap lists exactly the indexable pages

The full list with every code is in [docs/how-it-works.md](docs/how-it-works.md).

## Configuration

Thresholds, policies, link settings and title templates are in `mlseo.config.ts`. Every option and its default is documented in [`engine/config.ts`](engine/config.ts), and the title tokens are listed in [docs/templates.md](docs/templates.md). For example, to make stale facts hold a page instead of only warning:

```ts
export default defineConfig({
  site: { baseUrl: "https://www.example.com" },
  quality: { staleFacts: "hold" },
});
```

## Limits

- **It does not write your content.** The local paragraph for each location has to come from someone who knows the place. The kit only checks that it exists and is not a copy.
- **It cannot promise rankings.** It removes common reasons location pages fail. It does not make a business more relevant or better reviewed.
- **The connected services are tested against recorded responses, not live accounts.** The Search Console, IndexNow, Places and Business Profile adapters follow Google's and IndexNow's published API shapes and have unit tests with a stand-in for `fetch`. Run `gbp diff` and read its report before you ever run `gbp apply`.
- **Business Profile API access needs Google's approval** for your Cloud project, which can take days.
- **FAQ markup rarely produces a rich result now.** Google shows FAQ rich results for a small set of sites. The markup is still valid and still describes the page.
- **`llms.txt` is a proposal**, not a standard any search engine has committed to. It is written because it costs nothing.

## Development

```sh
npm test            # 39 tests, no network
npm run typecheck
npm run dev         # live preview while you edit templates
```

The engine in `engine/` is plain TypeScript with no framework. Astro only renders what the engine planned, so you can replace the templates without touching the checks. [docs/how-it-works.md](docs/how-it-works.md) explains the pipeline.

## Background

I work on search and measurement for a business with many locations. This project is a generic version of the approach I am applying there: one checked source of facts per location, pages that exist only when they have something of their own to say, and a gate before anything is published. It shares no code and no data with my employer, and the sample business is invented.

More of my work is at [mertatalay.com](https://mertatalay.com). A companion tool, [local-presence-audit](https://github.com/mert-atalay/local-presence-audit), scores a public Google listing in more depth than the listing check here.

## Licence

MIT. See [LICENSE](LICENSE).
