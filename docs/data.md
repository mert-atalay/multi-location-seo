# The data folder

The kit reads `data/` when it exists and the bundled demo in `examples/northbound/` otherwise. Create your own with `npm run mlseo init`.

Each table can be a `.csv` or a `.json` file (an array of records with the same field names). CSV is easier to keep in a spreadsheet. Dates are always `YYYY-MM-DD`.

## brand.json

| Field | Required | What it is |
| --- | --- | --- |
| `name` | yes | The brand name as customers know it. It is put in front of each location name: "Northbound Cycle Kitsilano". |
| `schemaType` | yes | A schema.org type for your locations, such as `Dentist`, `Restaurant`, `AutoRepair` or `BikeStore`. Use `LocalBusiness` if nothing closer fits. |
| `category` | yes | A lower-case noun for titles: "bike shop in Calgary". |
| `tagline` | yes | One line. It is the heading of the home page. |
| `description` | yes | Two or three sentences. Used on the home page and as its meta description. |
| `legalName`, `logo`, `email`, `priceRange` | no | Added to the organization markup and the footer when present. |
| `currency` | no | ISO code used for prices when a location's country is not one the kit knows. |
| `bookingUrl`, `bookingLabel` | no | The default button on location pages. A location can override the link. |
| `sameAs` | no | A list of the brand's official profile URLs: social profiles, and a Wikipedia or Wikidata page if one exists. Linked in the footer and stated in the organisation markup. Pages for single locations belong in the `profiles` column instead. |

## locations.csv

One row per physical location.

| Column | Required | What it is |
| --- | --- | --- |
| `id` | yes | A short stable code that never changes, for example `van-kits`. Other files refer to it. If you use Google Business Profile, set the listing's store code to the same value. |
| `slug` | no | The URL part. Left empty, it is made from the city and name: `vancouver-kitsilano`. Names written in a non-Latin script need a slug of their own. |
| `name` | yes | The short location name without the brand: `Kitsilano`. |
| `status` | yes | `open`, `coming-soon`, `temporarily-closed` or `closed`. |
| `opens_on` | for coming-soon | The opening date. |
| `street`, `unit`, `city` | yes (unit optional) | The address as it should be printed. |
| `region` | yes | The region code used in addresses: `BC`, `WA`. |
| `region_name` | no | The full name, used for hub pages: `British Columbia`. |
| `postal_code`, `country` | yes | Country is a two-letter code such as `CA` or `US`. |
| `lat`, `lng` | yes | Coordinates of the entrance. Used for nearby locations, distance sorting and markup. |
| `phone` | yes | International format: `+16045550142`, `+442079460958`. North American numbers may also be written `(604) 555-0142`. Leave out extensions and the British `(0)`; a number the kit would have to guess at is refused. |
| `email` | no | Shown on the page when present. |
| `hours` | for open locations | See the format below. |
| `special_hours` | no | Holiday and other one-off hours: `2026-12-24 10:00-15:00; 2026-12-25 closed`. Shown on the page, added to the markup and compared with the Google listing. Dates that have passed are ignored. |
| `neighbourhood` | no | Shown under the heading. |
| `local_intro` | yes, to be indexed | The paragraph only this location could have. At least 40 words by default. See "Local text" below. |
| `directions`, `parking` | no | Short practical notes. |
| `manager` | no | A name to show on the page. |
| `photo`, `photo_alt` | no | A path under `public/` or an `https://` URL, and its description. |
| `place_id` | no | The Google Maps place id. Needed for the listing check, and used to match Business Profile listings. |
| `profiles` | no | This location's own pages on other platforms, as `https://` URLs separated by semicolons: Apple Maps, Bing Places, Yelp, Facebook and so on. Shown under "Also on" and added to the markup as `sameAs`. Two locations must not share one. See [ai-search.md](ai-search.md#profiles-elsewhere). |
| `booking_url` | no | Overrides the brand's booking link for this location. |
| `announcement`, `announcement_expires` | no | A dated notice at the top of the page. It disappears by itself the day after it expires. An announcement without an end date is an error. |
| `verified_on` | yes | The date someone who knows confirmed the facts in this row. |
| `review_by` | yes | The date the facts must be confirmed again. After it, the location gets a warning (or is held, if you set `quality.staleFacts` to `hold`). |
| `redirect_to` | for closed | The `id` of the location that should receive visitors to the closed location's URL. |

### Hours format

```
Mo-Fr 09:00-18:00; Sa 10:00-17:00; Su closed
Tu-Sa 10:00-18:00; Su-Mo closed
Mo,We,Fr 08:00-12:00; Mo,We,Fr 13:00-17:00
```

Days are `Mo Tu We Th Fr Sa Su`. Times are 24-hour. A day you leave out is treated as closed. Two intervals on one day are written as two entries.

- Closing at midnight is `18:00-00:00` or `18:00-24:00`.
- A range that ends before it starts runs past midnight: `Fr 22:00-02:00` is Friday night until 2 am on Saturday.
- Open all day is `00:00-24:00`.
- Overlapping intervals, and a day listed as both open and closed, are errors.

### Local text

`local_intro` decides whether a location page is worth indexing. Write what is true of this location and no other: the building, the street, what people mostly come here for, who runs it, what is different about it. The check masks the location's name, city and street before comparing rows, so a sentence reused with the name swapped still counts as a copy.

## services.csv

| Column | Required | What it is |
| --- | --- | --- |
| `id` | yes | A short stable code: `tune-up`. |
| `slug` | no | Made from the name when empty. |
| `name` | yes | As customers would search for it. |
| `summary` | yes | One sentence. Used in lists and meta descriptions. |
| `description` | yes | What is included, how long it takes, who it is for. Fewer than 30 words gets a warning. Separate paragraphs with a blank line. |
| `duration` | no | Free text: `90 minutes`. |

## offerings.csv

Which location offers which service.

| Column | Required | What it is |
| --- | --- | --- |
| `location_id`, `service_id` | yes | Must match the ids in the other two files. |
| `price_from` | no | A number without a currency sign. The currency comes from the location's country. |
| `local_note` | no | What is different about this service at this location. With 40 words or more, the pair gets its own page at `/locations/<slug>/<service>/`. Without it, the service is simply listed on the location page. |

Leaving `local_note` empty is the normal case. Only write one when there is something real to say.

## faqs.csv

| Column | What it is |
| --- | --- |
| `scope` | `brand` (shown on the home page), `service:<id>` (on that service's page) or `location:<id>` (on that location's page). |
| `question`, `answer` | Shown on the page. FAQ markup is written only for questions that are visible. |

## Keeping the data somewhere else

Under `sources` in `mlseo.config.ts`, map a file name to a URL:

```ts
sources: {
  "locations.csv": "https://docs.google.com/spreadsheets/d/e/<id>/pub?gid=0&single=true&output=csv",
},
```

`npm run mlseo pull` downloads each one into `data/`. Commit the result. That way every change to a phone number or an opening time appears as a diff someone can review before it is published, and a build can always be repeated.
