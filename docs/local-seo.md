# The local side

A location is found through its listing and through searches made near it, at least as often as through its web page. These commands cover that side. Each needs a key; setup is in [adapters.md](adapters.md).

| Question | Command | Report |
| --- | --- | --- |
| Do the website and the Google listing say the same thing? | `npm run mlseo gbp diff` | `reports/gbp-sync.md` |
| Is each listing healthy compared with the others? | `npm run mlseo listings` | `reports/listings.md` |
| Where does each location rank in the area around it? | `npm run grid` | `reports/grid.html` |
| Are the holiday hours right everywhere? | `special_hours` column, then `gbp diff` | page, markup and listing |

## Name, address, phone and hours in one place

The same row produces the visible page, the structured data and the listing update, so the three cannot disagree with each other. What can still disagree is the row and the real world, which is what `verified_on` and `review_by` are for.

`gbp diff` compares four things per location: phone, website link, regular hours and holiday hours (plus the address, for information). Holiday hours are compared day by day. `gbp apply -- --yes` pushes phone, website link and hours. See [adapters.md](adapters.md) for what is pushed by default and what has to be asked for by name.

**Website link.** The link on each listing should go to that location's own page, not the home page. Set `listings.websiteParams` to add tracking parameters, so visits from listings can be told apart in your analytics:

```ts
listings: { websiteParams: "utm_source=google&utm_medium=organic&utm_campaign=business-profile" },
```

## Holiday hours

Wrong holiday hours are the most common way a listing misleads a customer, and for a chain they have to be right in many places at once.

Put them in the `special_hours` column:

```
2026-12-24 10:00-15:00; 2026-12-25 closed; 2026-12-26 closed; 2027-01-01 closed
```

From that one value:

- the location page shows a "Holiday hours" table, with dates that have passed removed automatically
- the structured data gets `specialOpeningHoursSpecification`
- `gbp diff` shows, day by day, whether the listing has the same days
- `npm run mlseo gbp apply -- --yes --only special-hours` pushes them

The push replaces every special day on the listing with the days in the data, so a day the listing has and the data lacks would be deleted. `gbp diff` lists those days first, then the days that would be added and the days whose hours would change:

```
van-kits       special-hours, from 2026-11-28
                        would be removed from the listing: 2027-01-02 closed
                        held back: the update would remove 2027-01-02
van-mtp        special-hours, from 2026-11-28
                        would be removed from the listing: none
                        would be added: 2026-12-24 10:00-15:00
                        would change: 2026-12-26 from 10:00-14:00 to closed
```

Days are compared, and sent, from today in the time zone set in `mlseo.config.ts` so past dates are never sent to Google. For multi-timezone networks, set `site.timeZone` to your westernmost location's time zone. An overnight listing period that started yesterday evening and ends today still holds that location's holiday update back.

`gbp apply` does not send holiday hours to a location where they would remove a day. That location's phone, website link and regular hours are still sent, because they are separate fields and cannot touch its holiday days. `reports/gbp-sync.md` lists every held-back location under "Held back". For each day:

- If the listing is right, add the day to `special_hours` and run `gbp diff` again.
- If the day should go, approve that location and date, and nothing else. The report gives the exact command, for example:

  ```sh
  npm run mlseo gbp apply -- --yes --only special-hours --location van-kits --allow-removals van-kits=2027-01-02
  ```

An approval counts only while the days that would be removed are exactly the ones approved. If the listing gains another day the data lacks before you run it, or an approved day is no longer on the listing, that location is held back again and the report says the removal set changed since the review.

**Known limitation: holiday hours past midnight.** Business Profile takes each holiday period on its own date and shorter than 24 hours. The kit does not yet write a period that ends on the next day, so it holds back a location's holiday hours (and only those) when, from today on, the data has a day that closes at or before it opens (`20:00-02:00`) or is open a full 24 hours (`00:00-24:00`), or the listing has an active period that ends on the next day (including one that started yesterday evening and ends today). Closing at midnight (`18:00-24:00`) is fine. Change those locations' holiday hours on Business Profile by hand. Approving removals does not change this.

## Listing health

`npm run mlseo listings` reads each public listing and writes one table for the whole network: business status, primary category, rating, review count and how many facts differ from the data. It then points out:

- a listing rated below `listings.minRating` (4.0 by default)
- a listing with fewer than half the network's median review count
- a listing whose primary category differs from the one most of your listings use

The category check matters more than it looks. The primary category is one of the strongest inputs to local ranking, and in a chain it is often wrong on a handful of listings that were created by hand.

The kit does not collect or display reviews, and it does not add review stars to your markup. Google does not show stars for a business's own reviews on its own site.

## The rank grid

One ranking number per keyword says little about a physical location, because the results change every few blocks. A grid measures the same search from many points around the location.

```sh
npm run grid -- --demo                      # made-up ranks, no key needed
npm run grid -- --dry-run                   # how many billed searches a real run would make
npm run grid -- --location van-kits --yes   # one location
npm run grid -- --yes                       # every open location with a place_id
```

Settings, under `grid` in `mlseo.config.ts`:

| Setting | Default | Meaning |
| --- | --- | --- |
| `keywords` | none | What customers type: `["bike shop", "bike repair"]`. Required for a real run. |
| `size` | 5 | Points per side. 5 means 25 searches per phrase per location. |
| `spacingKm` | 1.5 | Distance between neighbouring points. Use less in dense cities, more in suburbs. |
| `provider` | `places` | `places` or `dataforseo`. See below. |
| `language` | `en` | Language of the search. |

### Reading the report

- **A number** is the location's position in the results for a search made from that point. The centre cell is the location itself.
- **In top 3** is the share of points where it is in the first three results, which is roughly the area where it appears in the local pack.
- **Average position** counts "not found" as one place below the depth looked at (21), so a location that vanishes at the edges is not flattered.
- **First place elsewhere** names who holds position one at the points where this location does not.
- **Behind a sister location** counts points where one of your own locations ranks above this one. A purple outline marks them.

That last figure is the one a single-location tool cannot give you. When two of your locations are close, one usually takes most of the shared area. That is fine if the split matches where each location's customers come from. It is a problem when a stronger listing hides a location that is closer to the searcher, which usually traces back to that location's listing: fewer reviews, a different category, a missing website link.

### What moves a grid

In rough order of how often it is the cause:

1. Distance. You cannot change it, and it explains most of the fade towards the edges.
2. The primary category of the listing.
3. Review count and rating compared with the businesses that outrank you at those points.
4. Whether the listing's website link goes to a page about that location, with the same name, address and phone.
5. Whether that page says something specific about the location.

Items 2 to 5 are what the rest of this kit checks.

### The two sources

| | `places` | `dataforseo` |
| --- | --- | --- |
| Data | Google Places API (New), Text Search | Google Maps results, read through DataForSEO |
| Key | `GOOGLE_MAPS_API_KEY` | `DATAFORSEO_LOGIN`, `DATAFORSEO_PASSWORD` |
| Faithfulness | Google's own ranking of places for the phrase near that point. Close to Maps, not guaranteed identical. | What Maps shows for that point and zoom |
| Depth | 20 results | 20 results |

Both bill per search. The command prints the number of searches first, stops if it is over 100, and continues only with `--yes`. Check your provider's current price before a large run: 50 locations, 3 phrases and a 5 by 5 grid is 3,750 searches.

Locations are recognised in the results by `place_id`, so a location without one is skipped. Results are kept in `.mlseo/grid.json`, and the next report shows the change since the last run.

`--demo` uses ranks generated from a fixed formula so the report can be shown without a key. It says so at the top of the report, and it is not evidence of anything.
