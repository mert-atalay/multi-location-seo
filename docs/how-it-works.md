# How it works

```
data/                  engine/                                   src/               dist/
brand.json     load    typed records     plan    page plan       Astro templates    HTML
locations.csv  ----->  + findings        ----->  + findings  --> render the plan -> sitemap, robots, llms.txt
services.csv                              link   link graph                         _redirects
offerings.csv                            ----->  + findings                            |
faqs.csv                                                          audit  <-------------+
```

1. **Load** (`engine/load.ts`). Each row is checked. A row with an error is reported and left out, so one bad row cannot break the others or reach a page.
2. **Plan** (`engine/plan.ts`). Decides every URL the site will have, its title, heading and description, and whether it may be indexed. Nothing is rendered yet.
3. **Link** (`engine/links.ts`). The functions that tell the templates what to link to are the same functions the link graph is built from, so the link report describes what is really rendered.
4. **Render** (`src/`). One Astro route renders every page in the plan. A page that is not in the plan is not built.
5. **Write** (`engine/integration.ts`). When the build ends, the sitemap, `robots.txt`, `llms.txt`, redirects and the IndexNow key file are written.
6. **Audit** (`engine/audit.ts`). The built HTML is read back and compared with the plan.

`npm run build` runs all six. A plain `astro build` runs 1 to 5 and still refuses to build when the data has errors.

## Three outcomes for a page

| Outcome | What happens | Example |
| --- | --- | --- |
| **Built and indexable** | In the sitemap, no robots tag | An open location with its own local text |
| **Held** | Built and linked for visitors, `noindex, follow`, not in the sitemap | A location opening next month; a page whose text copies another |
| **Not built** | No URL at all; the reason is recorded | "Rentals at Fernwood" when the pair has no local note |

Held pages return to the index by themselves once the cause is fixed and the site is rebuilt.

## Policies

Three situations can be handled three ways. Set them under `quality` in `mlseo.config.ts`.

| Setting | Default | `hold` | `warn` | `error` |
| --- | --- | --- | --- | --- |
| `thinContent` | `hold` | noindex until rewritten | page stays indexable | build is blocked |
| `nearDuplicate` | `hold` | both pages noindex | both stay indexable | build is blocked |
| `staleFacts` | `warn` | noindex until re-confirmed | page stays indexable | build is blocked |

`comingSoon` is `noindex` (default) or `index`.

## Near-duplicate detection

The local text of each location is split into overlapping three-word sequences after the location's name, city, neighbourhood, region and street are replaced with a neutral token. Two texts are compared by the share of sequences they have in common. At 0.5 or more (the default `nearDuplicateThreshold`), both pages are flagged.

Masking is the point. "Our Kitsilano shop offers friendly service" and "Our Beltline shop offers friendly service" share no place name, and they are the same sentence.

## Internal links

| From | To |
| --- | --- |
| Home | Finder, services index, region hubs, every service |
| Finder | Every location, region hubs |
| Region hub | Its city hubs and locations |
| City hub | Its locations |
| Location | Its services (the pair page where one exists, the general service page otherwise), up to 3 nearest locations within 75 km |
| Service | Every location offering it, the other services |
| Service at location | The service page, the other services at that location, the same service at nearby locations |

Every page also carries breadcrumbs. Header and footer links exist but are not counted in the "links in" figures, because they say nothing about how well a page is connected.

## Finding codes

### Configuration

| Code | Severity | Meaning |
| --- | --- | --- |
| `config/bad-base-url` | error | The site address is empty or is not of the form `https://www.example.com` |
| `config/bad-time-zone` | error | `site.timeZone` is not a time zone name |
| `config/bad-content-signal` | error or warning | `ai.contentSignal` has an unknown key or value, or contradicts `ai.training` |

### Data

| Code | Severity | Meaning |
| --- | --- | --- |
| `data/missing-file`, `data/unreadable-file` | error | A file is absent or cannot be parsed |
| `data/no-locations` | error | The locations file has no rows |
| `data/missing-value` | error | A required field is empty |
| `data/duplicate-id`, `data/duplicate-slug` | error | Two rows share an id or a URL |
| `data/bad-slug`, `data/bad-status`, `data/bad-country`, `data/bad-date`, `data/bad-link`, `data/bad-price` | error | A value is not in the expected form |
| `data/bad-phone`, `data/bad-hours`, `data/bad-coordinates` | error | The value could not be read; the message says why |
| `data/duplicate-address` | error | Two live locations at the same address |
| `data/duplicate-phone` | warning | Two live locations share a phone number |
| `data/duplicate-profile` | warning | Two locations share a profile URL, or a location lists the brand's own page |
| `data/no-sameas` | note | `sameAs` in brand.json is an empty list |
| `data/coordinates-far` | warning | More than 60 km from another location in the same city |
| `data/missing-alt` | warning | A photo with no description |
| `data/closed-without-redirect` | warning | A closed location's URL will return 404 |
| `data/bad-redirect` | error | `redirect_to` does not name a live location |
| `data/unknown-reference` | error | An offering or FAQ points at an id that does not exist |

### Content

| Code | Severity | Meaning |
| --- | --- | --- |
| `content/placeholder` | error | Text such as "TBD", "lorem ipsum" or "[confirm]" |
| `content/thin-location` | by policy | `local_intro` is shorter than the minimum |
| `content/near-duplicate` | by policy | Local text copies another row |
| `content/stale-facts` | by policy | `review_by` has passed |
| `content/thin-service` | warning | A service description under 30 words |
| `content/expired-announcement` | note | An announcement past its end date is no longer shown |
| `content/opening-date-passed` | warning | A coming-soon location whose opening date has passed |

### Pages and links

| Code | Severity | Meaning |
| --- | --- | --- |
| `page/duplicate-url`, `page/duplicate-title` | error | Two pages would share a URL or a title |
| `page/unfilled-token` | error | A template uses a `{token}` the engine does not know |
| `page/title-length`, `page/description-length` | warning | Outside the range you set |
| `links/unreachable` | error | No page links to it |
| `links/too-deep` | warning | More clicks from home than `maxClickDepth` |
| `links/few-inbound` | warning | Fewer content links than `minInboundLinks` |

### Built site

| Code | Meaning |
| --- | --- |
| `built/missing-page`, `built/unplanned-page` | The build and the plan disagree about which pages exist |
| `built/h1-count`, `built/h1-mismatch`, `built/title-mismatch`, `built/description-mismatch` | A template changed what the plan decided |
| `built/canonical`, `built/robots` | Wrong canonical, or a held page that is indexable |
| `built/schema-missing`, `built/schema-invalid` | No structured data, or invalid JSON |
| `built/schema-not-visible` | The markup states a name, address, phone or question the visitor cannot read |
| `built/schema-hours` | Hours marked up for a location that is not open |
| `built/broken-link`, `built/planned-link-missing` | A link to nowhere, or a planned link the template dropped |
| `built/sitemap` | The sitemap and the set of indexable pages differ |
| `built/robots-blocks-search` | The built `robots.txt` shuts out an AI search or user crawler |
| `built/markdown-missing`, `built/markdown-facts` | An indexable location page has no Markdown copy, or the copy lacks the phone or street |
| `built/markdown-unplanned` | A Markdown copy exists for a held page |

### Listings (`npm run mlseo listings`)

| Code | Meaning |
| --- | --- |
| `listing/no-place-id` | The row has no `place_id`, so its listing was not read |
| `listing/status`, `listing/name`, `listing/phone`, `listing/website`, `listing/hours` | The public listing and the data disagree |
| `listing/low-rating` | Rated below `listings.minRating` |
| `listing/few-reviews` | Fewer than half the network's median review count |
| `listing/category` | A primary category different from the one most of your listings use |

### Live site (`npm run mlseo live`)

| Code | Meaning |
| --- | --- |
| `live/unreachable` | The page did not answer with status 200 |
| `live/fact-not-visible` | The street, postal code or phone in the data is not on the page |
| `live/noindex`, `live/canonical`, `live/h1-count` | The page hides itself, names another page as canonical, or has no single main heading |
| `live/schema-missing`, `live/schema-invalid`, `live/schema-incomplete` | No usable structured data, or a field missing from it |
| `live/schema-mismatch`, `live/schema-hours` | The structured data states a different phone, address, position or opening hours |

### AI search (`npm run mlseo live`)

| Code | Meaning |
| --- | --- |
| `ai/crawler-blocked` | `robots.txt` keeps an AI search or user crawler away from location pages |
| `ai/training-blocked` | The training crawlers that are blocked. A note: this may be deliberate |
| `ai/robots-unreadable` | `robots.txt` answered with an error, so access is unknown |
| `ai/no-robots`, `ai/no-llms-txt` | The site has no `robots.txt`, or no `llms.txt` |
| `ai/content-signal` | The Content-Signal line found in `robots.txt`, or what is wrong with it |
| `ai/nosnippet` | A page carries `nosnippet` or `max-snippet:0`, so Google will not quote it |
| `ai/no-answer-passage` | No paragraph states the location's street and city in a sentence |

See [ai-search.md](ai-search.md) for what each one means in practice.

## Dates

Checks that depend on the date (stale facts, announcements, holiday hours) use today's date in the time zone you set as `site.timeZone`, for example `"America/Toronto"`. Set it. Without it the date comes from the computer running the build, and most build services run in UTC, where the day changes hours before it does at your locations.

Set `MLSEO_TODAY=2027-01-15` to see what a future build would say. The demo freezes its date in `examples/northbound/meta.json` so its reports stay the same; your own data folder does not need that file.
