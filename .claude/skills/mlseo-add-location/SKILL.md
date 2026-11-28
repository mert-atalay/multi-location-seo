---
name: mlseo-add-location
description: Add, move, reopen or close a location in a multi-location-seo site. Use when a location opens, changes address, phone or hours, closes for a while, or closes for good.
---

# Add or change a location

The location's row in the data folder is the only place its facts are written. Pages, structured data and Google Business Profile updates are all produced from it.

## Before editing

1. Run `npm run mlseo where` to see which data folder is in use. Edit that folder, never `examples/`, unless the user is working on the demo.
2. Read `docs/data.md` for the meaning of each column.
3. Ask the user for any fact you do not have. Never guess an address, phone number, opening time or coordinate, and never copy one from a search result without the user confirming it.

## Adding a location

1. Add one row to `locations.csv` (or `locations.json`).
   - `id`: short, stable, never reused. Follow the pattern of the existing ids.
   - `status`: `coming-soon` with `opens_on` until the doors are open, then `open`.
   - `lat`, `lng`: the entrance, to at least four decimal places.
   - `hours`: the format `Mo-Fr 09:00-18:00; Sa 10:00-17:00; Su closed`.
   - `verified_on`: today, if the user confirmed the facts today. `review_by`: ask the user; six months later is a sensible default to propose.
2. Add its rows to `offerings.csv`, one per service it offers.
3. Leave `local_intro` empty if nobody has given you the local facts. The page will be held out of the index, which is the correct result. Use the `mlseo-write-local-content` skill when the facts are available.

## Changing a fact

Edit the value, and set `verified_on` to today only if the user confirmed the whole row, not just that one field.

## Closing a location

- For a while: `status` = `temporarily-closed`. The page stays, without hours in the markup.
- For good: `status` = `closed` and `redirect_to` = the `id` of the nearest live location. Do not delete the row; the redirect is generated from it.

## After editing

1. Run `npm run check`.
2. Fix every error. Report every warning to the user with its fix.
3. Tell the user which pages were added, held or removed (`npm run plan`).
4. If the user syncs Google Business Profile, remind them that `npm run mlseo gbp diff` will now show the change. Do not run `gbp apply` unless they ask.
