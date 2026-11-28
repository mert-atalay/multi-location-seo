---
name: mlseo-local-rank-review
description: Run and interpret the local rank grid for a multi-location-seo site, and turn it into a short list of actions. Use when asked how locations rank in Maps or local search, why a location is not showing up nearby, or whether sister locations are competing with each other.
---

# Review local rankings

## Running it

1. `npm run grid -- --dry-run` prints how many billed searches a run would make. Tell the user the number before running anything that costs money.
2. Run only what the user asked for. One location: `npm run grid -- --location <id> --yes`. Everything: `npm run grid -- --yes`.
3. If no search phrases are configured, ask the user which phrases their customers type. Do not invent a list. Two or three phrases per business are enough.
4. `--demo` produces made-up ranks. Never present demo output as a finding about the real business.

A location needs `place_id` in its row to be measured. For a missing one, ask the user for it.

## Reading `reports/grid.md`

For each location and phrase, look at four things in this order:

1. **The centre.** If the location is not in the top 3 at its own door, the problem is the listing or the category, not distance.
2. **The shape.** Even fade in every direction is normal. A hole on one side usually means a strong competitor there, or a sister location.
3. **First place elsewhere.** The names that hold position one where this location does not. If one name owns the map, compare that business's listing with this one: category, review count, rating.
4. **Behind a sister location.** If another of the brand's locations ranks above this one at many points, check whether that matches where each location's customers really come from.

Then connect the grid to the other reports:

- `npm run mlseo listings` for this location's category, rating and review count against the network.
- `npm run mlseo gbp diff` for a wrong phone, hours or website link.
- `npm run check` for a held or thin location page.

## What to recommend

Offer only actions the evidence supports, most likely cause first:

| What you see | What to suggest |
| --- | --- |
| Weak at the centre, and `listing/category` reported | Correct the primary category in Business Profile |
| Weak everywhere, far fewer reviews than the leaders | A plan to ask customers for reviews at this location |
| Listing links to the home page (`listing/website`) | Point it at the location's own page: `gbp apply --only website` |
| Location page is held as thin or copied | Write real local text: the `mlseo-write-local-content` skill |
| A sister location wins most of the shared area | Usually acceptable. Raise it only if the weaker listing has a fixable fault |
| Strong at the centre, fading with distance | Nothing to fix. Say so. |

## Do not

- Promise that a change will move a ranking, or by how much.
- Recommend adding city or keyword names to the business name on the listing. It breaks Google's guidelines and can get a listing suspended.
- Recommend pages for areas where the business has no location.
- Compare a real run with a demo run.

## Report back

Give the user: the two or three locations that most need attention and why, what you would do first for each, and what the grid cannot tell them (it measures position, not calls, visits or sales).
