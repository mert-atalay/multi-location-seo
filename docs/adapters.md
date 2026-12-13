# Connected services

Everything here is optional. The site builds without any key. Put keys in `.env` (copy `.env.example`); that file is in `.gitignore` and must stay out of version control.

**How these were tested.** Each adapter follows the provider's published API and has unit tests that replace `fetch` with a stand-in, so the request it sends and the way it reads the answer are checked. They have not been run against live accounts as part of this project. Start with the read-only commands and read the report before using anything that writes.

## Google Sheets as the data source

1. Put each table on its own tab, with the column names from [data.md](data.md) in the first row.
2. File > Share > Publish to web. Choose the tab and "Comma-separated values". Copy the link.
3. Add it under `sources` in `mlseo.config.ts`, keyed by file name (`"locations.csv"`).
4. `npm run mlseo pull`, then `git diff data/` to see what changed, then `npm run check`.

A published sheet is readable by anyone with the link. Do not keep anything in it that is not meant to appear on the website.

## Index monitoring (Google Search Console)

`npm run mlseo index-status` asks the URL Inspection API about the pages in your sitemap and writes `reports/index-status.md`.

1. In Google Cloud, create a project, enable the **Google Search Console API**, and create a service account with a JSON key.
2. In Search Console, open Settings > Users and permissions and add the service account's email address as a user.
3. Set `GSC_PROPERTY` exactly as Search Console names the property (`sc-domain:example.com` or `https://www.example.com/`) and `GOOGLE_APPLICATION_CREDENTIALS` to the path of the key file.

Google allows about 2,000 inspections per property per day. The command checks 200 URLs per run by default (`--limit`), starting with the ones checked longest ago, and keeps its history in `.mlseo/index-status.json`. Commit that file, or cache it in CI, so each run continues where the last one stopped.

The report's "Needs attention" section lists pages that dropped out of the index, pages Google has not indexed, and pages where Google chose a different canonical.

## IndexNow

`npm run mlseo indexnow` sends the URLs whose last-modified date changed since the last submission. Bing, Yandex, Naver, Seznam and Yep take part. Google does not.

1. Choose a key: 8 to 128 letters, digits or hyphens. Set `INDEXNOW_KEY`, in `.env` and in your host's build environment.
2. Build and deploy. The build writes `<key>.txt` to the site root, which proves you own the site.
3. Run `npm run mlseo indexnow` after each deploy. Use `--dry-run` to see the list first and `--all` to send everything.

The last submission is remembered in `.mlseo/indexnow.json`.

## Rank grid (Google Places API or DataForSEO)

`npm run grid` is described in [local-seo.md](local-seo.md). It needs one of:

- `GOOGLE_MAPS_API_KEY`, with **Places API (New)** enabled (`grid.provider: "places"`, the default). The same key serves the listing check.
- `DATAFORSEO_LOGIN` and `DATAFORSEO_PASSWORD` (`grid.provider: "dataforseo"`).

Every location to be measured needs its `place_id`. Use `--dry-run` to see how many billed searches a run will make.

## Listing check (Google Places API)

`npm run mlseo listings` reads each location's public Google listing and reports where it differs from your data: business status, name, phone, website link and hours. It also lists each listing's primary category, rating and review count, and points out the ones that stand apart from the rest of your network. It changes nothing.

1. Enable **Places API (New)** in Google Cloud and create an API key. Set `GOOGLE_MAPS_API_KEY`.
2. Put each listing's place id in the `place_id` column. Google's Place ID Finder shows it.

Each run makes one Place Details request per location, which Google bills. Check the current price for the fields used (name, address, phone, website, status, opening hours, rating, review count, primary category) before running it on hundreds of locations.

## Google Business Profile sync

The data folder is the source of truth, and the listings follow it.

| Command | What it does |
| --- | --- |
| `npm run mlseo gbp import` | Writes your existing listings to `data/locations.from-gbp.csv`. Nothing on Google changes. |
| `npm run mlseo gbp diff` | Writes `reports/gbp-sync.md`: every field that differs (phone, website link, hours, holiday hours, address), for every matched location. Holiday hours are listed day by day: would be removed, would be added, would change, cannot be sent. Nothing changes. |
| `npm run mlseo gbp apply` | The same report for the chosen fields, with what would be submitted and held back. Nothing changes. |
| `npm run mlseo gbp apply -- --yes` | Submits the data's phone, website link and hours to the listings. |
| `npm run mlseo gbp apply -- --yes --only special-hours` | Submits holiday hours, except to a location where that would remove a day from the listing, or where a day runs past midnight. |
| `npm run mlseo gbp apply -- --yes --only special-hours --location van-kits --allow-removals van-kits=2027-01-02` | Submits van-kits's holiday hours, removing 2027-01-02 from its listing, provided that is exactly what the update would remove. |

Every `gbp` command takes `--location <id>` to work on one location, and `--only` to choose fields. An option it does not know stops it before anything is read.

**Exit codes** of `gbp apply -- --yes`, for scripts: `0` when every requested update was submitted, `2` when something was held back (the rest was submitted), `1` on an error (the report says what was submitted before it). `gbp diff` and `gbp apply` without `--yes` exit `0` unless there is an error. "Submitted" means Google accepted the request for review, not that the listing has changed.

### Setup

1. Ask Google for access to the Business Profile APIs for your Cloud project (the "GBP API access" request form). Approval can take several days.
2. Enable **My Business Business Information API** and **My Business Account Management API**.
3. Create an OAuth client and obtain a refresh token for a user who manages the listings, with the scope `https://www.googleapis.com/auth/business.manage`.
4. Set `GBP_ACCOUNT` (`accounts/<number>`), `GBP_CLIENT_ID`, `GBP_CLIENT_SECRET` and `GBP_REFRESH_TOKEN`.

### Matching rows to listings

A row is matched to a listing by store code first (the listing's store code equals the row's `id`), then by `place_id`. Unmatched rows and unmatched listings are both listed in the report. Setting the store code of every listing to your `id` is the most reliable way.

### What is pushed

| Field | Pushed by default | Notes |
| --- | --- | --- |
| Phone | yes | The row's number in international format |
| Website link | yes | The location's own page, not the home page. Add tracking parameters with `listings.websiteParams` in the config. |
| Regular hours | yes | Only for locations with status `open` |
| Holiday hours | no | Only with `--only special-hours`. The update replaces every special day on the listing with the upcoming days in the data. Where that would remove an upcoming day the data does not have, see below. |
| Address | no | Only with `--only address`. Google may ask the business to verify again after an address change. |
| Name, categories, description, photos | never | Edit these in Business Profile |

Choose fields with `--only`, for example `npm run mlseo gbp apply -- --yes --only hours`.

### Holiday days the data does not have

The holiday hours update replaces the listing's whole list of holiday days, so any day not in the update is deleted from the listing. Before sending, the kit compares the two lists from today on (so past dates are never sent to Google), and sorts every difference into groups:

- **would be removed:** on the listing, not in the data
- **would be added:** in the data, not on the listing
- **would change:** on both, with different hours, or closed on one side only
- **cannot be sent:** see "Holiday hours past midnight" below

Why today: the kit uses one date for the whole run in `site.timeZone` and never sends past dates to Google. For multi-timezone networks, set `site.timeZone` to the westernmost location's time zone. Active overnight periods on the listing that started yesterday evening and end today still hold that location's holiday update back so nothing is overwritten mid-window.

If any day would be removed, that location's holiday hours are held back and the report says which days. Its phone, website link and regular hours are still sent: each is a separate field in the update, so sending them cannot touch the holiday days, and a known wrong phone number should not wait on a holiday question. Locations where days would only be added or changed are sent as before, in bulk.

To send a held-back update, either add the missing days to `special_hours` (the listing was right), or approve the removal for that location and those dates (the listing was wrong):

```sh
npm run mlseo gbp apply -- --yes --only special-hours --allow-removals van-kits=2027-01-02,van-kits=2027-01-03,van-mtp=2027-01-03
```

The value is a comma-separated list of `location-id=date` pairs. An approval is checked again at the moment of sending:

- it must name a location matched to exactly one listing in this run (a typo, a location outside `--location`, or two listings with the same store code stop the run before anything is sent);
- the dates it names for a location must be exactly the dates that location's update would remove now. A new day on the listing, or an approved day that is no longer there, holds that location back again with "the removal set changed since the review".

### Holiday hours past midnight

A known limitation. Business Profile takes each holiday period on one date, shorter than 24 hours; a period may end on the next day only up to 11:59 in the morning. The kit does not write periods that end on the next day yet. So that it never sends a wrong date or deletes a period still in effect, it holds back a location's holiday hours when, from the day before today on:

- the data has a day that closes at or before it opens (`2026-12-31 20:00-02:00`, `21:00-12:30`), or is open a full 24 hours (`00:00-24:00`);
- the listing has a period that ends on the next day, such as Dec 31 20:00 to Jan 1 02:00. On Jan 1 that period may still be running, so it counts.

Closing at midnight (`18:00-24:00`) fits on one date and is sent. A held location's other fields still go. Approving removals does not lift this hold; change those holiday hours on Business Profile by hand.

### Using the functions directly

`diffListing` keeps the day-by-day comparison with the special-hours difference, together with the listing's periods and the date it was made for. `buildPatch` makes the comparison again from the row it is given and throws if it differs, or if the date differs, or if a special-hours difference has no comparison at all. Make the difference again rather than reusing an old one. `specialHoursHold` says why a location's holiday hours would be held back.

Google reviews edits before showing them, which can take from minutes to a few days, and it can reject an edit. Run `gbp diff` again later to confirm the listing changed.

### A safe first run

1. `npm run mlseo gbp diff` and read `reports/gbp-sync.md` from top to bottom.
2. For every difference, find out which side is right. If the listing is right, fix the row.
3. Run `gbp diff` again until only differences you want to push remain.
4. `npm run mlseo gbp apply -- --yes --only hours` for one field first. Add `--location <id>` to try one location first.
5. Holiday hours last, with `--only special-hours`. Settle every day under "Held back"; approve a removal only for the location and dates you checked.

## AI answer check

`npm run answers` asks one or more AI assistants, with web search on, the questions in `answers.prompts`, once per location, and writes `reports/answers.md`. What it measures and how to read it is in [ai-search.md](ai-search.md#the-ai-answer-check).

Choose the assistants in `mlseo.config.ts` under `answers.engines`, or per run with `--engine openai,perplexity`. Each needs a key from its provider:

| Assistant | Key in `.env` | Where to get it | What the kit calls |
| --- | --- | --- | --- |
| `openai` | `OPENAI_API_KEY` | platform.openai.com | Responses API, `web_search` tool, with the location's city, region and country as the searcher's place |
| `perplexity` | `PERPLEXITY_API_KEY` | perplexity.ai account settings, API | Agent API, `web_search` tool, with the location's coordinates |
| `gemini` | `GEMINI_API_KEY` | aistudio.google.com | `generateContent` with Grounding with Google Search |

Things to know:

- **Models are named in the config** (`answers.models`). Providers retire models several times a year. If a run fails with a "model not found" error, put a current model id there. The defaults were current in November 2026.
- **No searcher location is sent to Gemini**, so the place has to be in the question. The default questions include it, and a question that does not name the location's city gets a short sentence added saying where the customer is. Gemini also returns its sources as redirect addresses, so the report names the website but cannot tell whether your own page, rather than just your site, was used.
- **Cost.** Each question is billed for the model's tokens and usually a fee per search. `--dry-run` prints the number of questions. Runs above 40 questions need `--yes`.
- **History** is kept in `.mlseo/answers.json`, so the report can show the previous run's share next to this one. Only a complete run over every location, with no failed question, is saved there. `reports/answers.json` holds every answer's result from the last run, and any questions that failed.
- **Failures.** An error or an empty reply is reported separately and never counted as "not named". Three in a row stop the run.
- `npm run answers -- --demo` needs no key and writes a report from made-up answers, to show the format.

## Entity check

`npm run mlseo entity` needs no key. It searches Wikidata for the brand name through Wikidata's public API and writes `reports/entity.md`. It only reads.
