# multi-location-seo

Local, programmatic and AI search SEO for businesses with real locations: franchises, clinics, shops, schools, branches.

You keep one checked set of facts about your locations. The kit turns it into location pages, structured data and Google Business Profile updates, measures how each location ranks in the area around it and whether AI assistants name it, and refuses to publish pages that have nothing of their own to say.

It is a template repository: download it, replace the sample data with your own, add keys for the services you want, and run it.

![A generated location page: breadcrumbs, a dated notice, the local description, services with prices, and a box with address, phone and opening hours](docs/location-page.png)

*A page from the bundled example. Northbound Cycle, its addresses and its phone numbers are invented.*

## Who this is for

Most programmatic SEO tools were made for websites with no front door. They multiply a list of keywords by a list of cities and publish a page for each pair, whether or not the business is there. Google's spam policy on scaled content describes exactly that.

A business with 5, 50 or 500 physical locations is found in a different way, and has different problems:

- **People find it on a map.** The Google Business Profile listing and the results around each address matter as much as the web page.
- **Its facts drift.** The website says one closing time, the listing says another, the structured data a third, and nobody updated any of them for the holiday.
- **Its own locations compete.** In a city with three branches, one can sit above another for the same search.
- **Its pages copy each other.** Half the "service in city" pages are one paragraph with the name swapped.
- **Nobody knows what is indexed**, or which listings have gone stale.
- **Assistants now answer for it.** Someone asks ChatGPT or Google's AI Mode for a place nearby and gets one or two names. Whether a location is among them depends on crawlers being let in, on facts an assistant can quote, and on the directories it reads.

This kit is built around those problems. It has no feature for inventing pages about places where you have no location.

## What it does

| Area | What you get |
| --- | --- |
| **One source of facts** | Address, phone, hours and holiday hours are written once per location. The page, the structured data and the Google listing are all produced from that row. Every row carries the date its facts were confirmed and the date they are due again. |
| **Pages that earn their URL** | Location pages, service pages, region and city hubs and a location finder. A page for a service at one location is built only when that location has its own note about it. Everything skipped is listed with the reason. |
| **Held, not hidden** | A page that is thin, copied, overdue for review or not open yet is still built for visitors, but marked `noindex` and left out of the sitemap until it is fixed. |
| **Structured data** | `LocalBusiness` (or the subtype you choose) with address, coordinates, hours, holiday hours and services, plus breadcrumbs, FAQs and hub lists. It is audited against the visible page. |
| **Google Business Profile** | Import your listings as a starting dataset. See where each listing differs from the data. Push phone, website link, hours and holiday hours when you say so. |
| **Local rank grid** | Run the same search from a grid of points around each location and see where it ranks, who holds first place where it does not, and where a sister location is ahead of it. |
| **Listing health** | Status, primary category, rating and review count for every listing, with the outliers pointed out. |
| **AI search** | Each location's facts stated as sentences an assistant can quote, a Markdown copy of every location page, `llms.txt` and `llms-full.txt`, a `robots.txt` that separates AI search crawlers from training crawlers, and links from each location to its profiles on other platforms. |
| **AI answer check** | Ask ChatGPT search, Perplexity or Gemini what a customer would ask near each location. See whether the location was named, whether a sister location was named instead, and which websites the answer used. |
| **Index monitoring** | Which pages Google has indexed, which dropped out, and where Google chose a different canonical. |
| **A build that checks itself** | After the build, every page's HTML is compared with the plan: headings, canonicals, robots tags, structured data, links and the sitemap. |

![A five by five grid of search positions around one location, coloured by rank, with cells outlined where a sister location ranks higher](docs/grid.png)

*The rank grid report, here with synthetic example data. The purple outline marks points where one of the chain's other locations ranks above this one.*

## Two ways to use it

**1. Let it build the site.** The kit produces a complete static site with Astro. This is the path the example uses.

**2. Keep the website you have.** If your location pages already live in WordPress or another system and are staying there, keep only the facts here. `npm run mlseo live` compares your live pages and their structured data with the data and lists every disagreement, and reads your `robots.txt` for AI crawlers that are shut out. The Business Profile sync, the rank grid, the AI answer check, listing health and index monitoring all work the same. See [docs/existing-site.md](docs/existing-site.md).

## Try the example

You need Node 22 or newer.

```sh
git clone https://github.com/mert-atalay/multi-location-seo.git
cd multi-location-seo
npm install
npm run build
npm run preview
```

`npm run build` checks the sample data, builds 40 pages for an invented bike shop chain with 14 locations, and audits the result. No account or key is needed.

```sh
npm run grid -- --demo
```

writes `reports/grid.html`, the rank grid report, from made-up ranks so you can see it before adding a key.

The reports are committed here so you can read them first: [pre-build check](docs/example-check.md), [build audit](docs/example-audit.md), [rank grid](docs/example-grid.md).

## Use it for your business

1. **Create your data folder.**

   ```sh
   npm run mlseo init
   ```

   This creates `data/` with a `brand.json` and empty CSV files. From then on the kit reads `data/` and ignores the example.

2. **Fill in your locations.** Three ways, pick one:
   - Edit `data/locations.csv` in any spreadsheet program. Every column is explained in [docs/data.md](docs/data.md).
   - Keep the data in a Google Sheet, publish the tab as CSV, put the link under `sources` in `mlseo.config.ts`, and run `npm run mlseo pull`.
   - If your locations are on Google Business Profile, run `npm run mlseo gbp import`. It writes names, addresses, phone numbers, hours, holiday hours and place ids to a starter file. You add the local text.

3. **Check, then build.**

   ```sh
   npm run check
   npm run build
   ```

   `check` tells you what is wrong and how to fix it, row by row. `build` will not produce a site while there are errors.

4. **Set your address and time zone, then deploy.** Put your domain and your time zone in `mlseo.config.ts` (the domain can also come from `SITE_URL`), then deploy the `dist/` folder to any static host. See [docs/deploy.md](docs/deploy.md).

5. **Connect the local side.** Add keys to `.env` for the services you want. See [docs/local-seo.md](docs/local-seo.md) and [docs/adapters.md](docs/adapters.md).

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
| `npm run grid` | Rank grid around each location for your search phrases. Writes `reports/grid.html`. |
| `npm run answers` | Asks AI assistants what a customer would ask near each location. Writes `reports/answers.md`. |
| `npm run mlseo entity` | Looks the brand up on Wikidata and lists which locations have their own profiles. No key needed. |
| `npm run mlseo listings` | Compares each location with its public Google listing, with rating and review counts. Read only. |
| `npm run mlseo gbp diff` | Shows where your Business Profile listings differ from the data, with holiday hours day by day. `--location <id>` for one location. |
| `npm run mlseo gbp apply -- --yes` | Submits phone, website link and hours from the data to the listings. Exit code 0 when all was submitted, 2 when something was held back, 1 on an error. |
| `npm run mlseo gbp apply -- --yes --only special-hours` | Submits holiday hours. A location where that would remove a day from the listing is held back until you approve that location and date, for example `--allow-removals van-kits=2027-01-02`. |
| `npm run mlseo gbp import` | Writes your existing listings to a starter locations file. |
| `npm run mlseo live` | Compares the location pages of your existing website with the data, and checks AI crawler access. |
| `npm run mlseo index-status` | Asks Google Search Console which pages are indexed and reports what changed. |
| `npm run mlseo indexnow` | Tells Bing and the other IndexNow search engines which URLs changed. |
| `npm run mcp` | Starts the read-only MCP server for AI assistants. |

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
| `components/Visit.astro` | Address, phone, hours, holiday hours, directions link, booking button, date the facts were confirmed |
| `components/LocationCard.astro` | One location in a list, with status and distance |
| `components/FaqList.astro` | Visible questions and answers (FAQ markup is written only for these) |
| `templates/*.astro` | One template per page type. Edit these to change the layout. |

### Connected services

Each one is optional and needs its own key in `.env`. Setup steps are in [docs/adapters.md](docs/adapters.md).

| Service | Used for | Writes anything? |
| --- | --- | --- |
| Google Sheets (published CSV) | Keeping the data where non-developers can edit it | No |
| Google Business Profile, Business Information API | Importing listings; pushing phone, website link, hours and holiday hours | Only with `gbp apply --yes` |
| Google Places API (New) | Listing check, and the rank grid | No |
| DataForSEO, Google Maps results | The rank grid, as an alternative to the Places API | No |
| Google Search Console, URL Inspection API | Index monitoring | No |
| IndexNow | Telling Bing, Yandex, Naver, Seznam and Yep what changed | Sends URLs |
| OpenAI, Perplexity or Gemini API, with web search | The AI answer check | No |
| Wikidata | The entity check. No key | No |

### For AI assistants

**AI search.** How the kit handles AI crawlers, quotable facts, profiles on other platforms and the answer check is in [docs/ai-search.md](docs/ai-search.md).

**An MCP server.** `npm run mcp` starts a read-only [Model Context Protocol](https://modelcontextprotocol.io) server with six tools: `list_locations`, `get_location`, `get_page`, `plan`, `check` and `audit_live_page`. It gives an assistant the approved facts for each location, the title and structured data its page should have, and a way to check the live page. It has no tool that writes.

**A connection to your own website is optional, and yours to choose.** If you want an assistant to prepare page changes on an existing site, give it a second connection that matches your backend: a WordPress MCP server for WordPress, your platform's own for Webflow, Shopify and others. For WordPress, [wordpress-content-mcp](https://github.com/mert-atalay/wordpress-content-mcp) is a companion project that can only save drafts, so a person still publishes. [docs/existing-site.md](docs/existing-site.md) shows the setup.

**Skills.** Step-by-step instructions for routine jobs live in `.claude/skills/` and are indexed in [AGENTS.md](AGENTS.md).

| Skill | Use it when |
| --- | --- |
| `mlseo-add-location` | A location opens, moves or closes |
| `mlseo-write-local-content` | A location or service page is held as thin or copied |
| `mlseo-fix-findings` | `npm run check` or the audit reports problems |
| `mlseo-sync-listings` | The website and Google Business Profile should agree |
| `mlseo-local-rank-review` | You want to read a rank grid and decide what to do |
| `mlseo-ai-search-review` | You want to know whether AI assistants can reach, read and recommend the locations |
| `mlseo-update-existing-site` | Pages on an existing website should match the data |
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
- `robots.txt` lets every AI search crawler in
- Every indexable location page has its Markdown copy, with the phone and street from the data, and no held page has one

Against the outside world, when you connect it:

- Listing phone, website link, hours, holiday hours and status against the data
- Listings rated below your floor, with far fewer reviews than their sister locations, or in a different primary category
- Live pages whose visible facts or structured data disagree with the data
- AI search crawlers blocked by the live site's `robots.txt`, pages marked `nosnippet`, and pages with no sentence an assistant could quote

The full list with every code is in [docs/how-it-works.md](docs/how-it-works.md).

## Configuration

Thresholds, policies, link settings, grid settings, AI search settings and title templates are in `mlseo.config.ts`. Every option and its default is documented in [`engine/config.ts`](engine/config.ts), and the title tokens are listed in [docs/templates.md](docs/templates.md). For example:

```ts
export default defineConfig({
  site: { baseUrl: "https://www.example.com" },
  quality: { staleFacts: "hold" },
  grid: { keywords: ["bike shop", "bike repair"], size: 5, spacingKm: 1.5 },
  listings: { websiteParams: "utm_source=google&utm_medium=organic&utm_campaign=business-profile" },
  ai: { training: "disallow", contentSignal: "search=yes, ai-input=yes, ai-train=no" },
  answers: { engines: ["openai", "perplexity"], runs: 3 },
});
```

## Design decisions you might question

- **No review stars in the markup.** Google does not show review stars for a business's own reviews of itself on its own site, so `aggregateRating` is left out on purpose. Ratings are tracked in the listing report instead.
- **No "service in city" pages for cities without a location.** That page type is the fastest way to have a real business treated as spam.
- **Holiday hours and the address are never pushed to Google by default.** A holiday-hours update replaces every special day on the listing, and an address change can trigger re-verification. Both need to be asked for by name.
- **A holiday-hours update that would delete a day is held back, not the whole location.** If the listing has an upcoming holiday the data does not, sending would delete it, so that location's holiday hours wait until the day is added to the data or its removal is approved for that location and date (`--allow-removals van-kits=2027-01-02`). An approval lapses if the days to remove change before it is used. Its phone, website link and regular hours still go: they are separate fields and cannot touch the holiday days.
- **Holiday hours past midnight are held back, not sent.** Business Profile wants each holiday period on its own date, and the kit does not write periods that end on the next day yet, so a location with one (in the data from today onward, or on the listing including an overnight period still running today) keeps its holiday hours until they are changed by hand. Holiday dates are compared and sent from today in `site.timeZone` so past dates are never sent to Google (for multi-timezone networks, set `site.timeZone` to your westernmost location's time zone).
- **No "AI visibility score".** Nobody outside the AI companies knows how an assistant weighs its sources, so a number out of 100 would be invented. The kit reports what can be checked: a crawler is blocked or not, a location was named or not. The reasoning is in [docs/ai-search.md](docs/ai-search.md).
- **The assistant connection cannot write.** Facts flow from the data folder outward. An assistant can read them and check pages, and a person decides what is published.

## Limits

- **Addresses are laid out the North American way** ("City, Region Postal"), and every location needs a region code. Phone numbers from any country work in international format. One language per site.
- **It does not write your content.** The local paragraph for each location has to come from someone who knows the place. The kit only checks that it exists and is not a copy.
- **It cannot promise rankings.** It removes common reasons location pages and listings underperform. It does not make a business closer to the searcher or better reviewed.
- **The connected services are tested against recorded responses, not live accounts.** Every adapter follows the provider's published API and has unit tests with a stand-in for `fetch`. Start with the read-only commands, and read `gbp diff` before you ever run `gbp apply`.
- **The rank grid is a measurement, not Google Maps itself.** With the Places API it records the order Google's Places search returns from each point, which is close to Maps but not guaranteed to match. The DataForSEO option reads Maps results directly. Both cost money per search; the command shows the count before it runs.
- **The AI answer check is a sample.** Assistants answer the same question differently each time, and the API is not the consumer app, which knows who is asking and where they are. Ask each question several times and compare runs over months. It costs money per question; the command shows the count before it runs.
- **Business Profile API access needs Google's approval** for your Cloud project, which can take days.
- **FAQ markup rarely produces a rich result now.** It is still valid and still describes the page.
- **`llms.txt` and the Markdown copies are a proposal**, not a standard any search engine has committed to. They are written because they cost nothing and are always in step with the pages.

## Development

```sh
npm test            # 124 tests, no network
npm run typecheck
npm run dev         # live preview while you edit templates
```

The engine in `engine/` is plain TypeScript with no framework. Astro only renders what the engine planned, so you can replace the templates without touching the checks. [docs/how-it-works.md](docs/how-it-works.md) explains the pipeline.

## Background

I work on search and measurement for a business with more than fifty locations. This project is a generic version of the approach I am applying there: one checked source of facts per location, pages that exist only when they have something of their own to say, listings kept in step with the website, and a gate before anything is published. It shares no code and no data with my employer, and the sample business is invented.

There is a write-up at [mertatalay.com/work/multi-location-seo](https://mertatalay.com/work/multi-location-seo/). A companion tool, [local-presence-audit](https://github.com/mert-atalay/local-presence-audit), scores a public Google listing in more depth than the listing check here.

## Licence

MIT. See [LICENSE](LICENSE).
