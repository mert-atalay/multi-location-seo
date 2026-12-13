---
name: mlseo-sync-listings
description: Compare a multi-location-seo site's data with Google Business Profile listings and, when the user explicitly asks, push corrections. Use for NAP consistency work, listing audits, or after hours, phone numbers or URLs change.
---

# Keep the website and the listings in agreement

The data folder is the source of truth. A difference means one side is wrong, and you do not know which until someone checks.

## Read-only steps (always safe)

1. `npm run mlseo gbp diff` writes `reports/gbp-sync.md`: each matched location and every field that differs (phone, website link, hours, holiday hours, address).
2. `npm run mlseo listings` writes `reports/listings.md` from the public listing. It needs only a Maps key, also catches a wrong business status or name, and lists category, rating and review count for the whole network. It makes one billed request per location.
3. Summarise for the user: how many locations match, which fields differ, which rows have no listing, which listings have no row.

If a command says a key is missing, tell the user which variable to set and point them to `docs/adapters.md`. Never ask the user to paste a key, token or secret into the chat, and never print the contents of `.env`.

## Deciding each difference

For every difference ask: which is right, the row or the listing?

- The listing is right: correct the row, set `verified_on` if the user confirmed the row, run `npm run check`.
- The row is right: it is a candidate to push.
- Nobody knows: leave both alone and list it as an open question.

## Pushing changes

Only when the user has asked, in this conversation, to update the listings:

1. Show them the exact differences that will be pushed.
2. Start with one field: `npm run mlseo gbp apply -- --yes --only hours`.
3. Then the rest: `npm run mlseo gbp apply -- --yes` (phone, website link, hours). `--location <id>` limits any run to one location.
4. Never include `address` unless the user names it. Google may require the business to verify again after an address change.
5. Never include `special-hours` unless the user names it. That update replaces every special day on the listing with the upcoming days in the data, so a holiday the listing has and the data lacks would be removed. `gbp diff` lists those days under "Would be removed from the listing"; show them to the user first.
6. `gbp apply` holds back holiday hours at any location where they would remove a day, and lists those days under "Held back" in the report with the exact approval command. Never add `--allow-removals` on your own. Ask the user about each held-back day: if the listing is right, add the day to `special_hours`. If the user confirms, in this conversation, that a day should go, approve only that location and date: `npm run mlseo gbp apply -- --yes --only special-hours --location van-kits --allow-removals van-kits=2027-01-02`. If the run says "the removal set changed since the review", show the user the new list and ask again; do not widen the approval yourself.
7. Holiday hours that run past midnight, on either side, are held back and cannot be approved. Tell the user to change them on Business Profile by hand.
8. Exit code 2 from `gbp apply --yes` means something was held back and the rest was submitted; 1 means an error, and the report says what was submitted before it. Do not rerun everything after either: run `gbp diff` and act on what is still different. "Submitted" means Google accepted the request for review, not that the listing changed.

Tell the user that Google reviews edits and may take days to show them or may reject them, and that running `gbp diff` again later confirms the result.

## Unmatched rows

Matching uses the listing's store code (equal to the row's `id`), then `place_id`. For an unmatched row, ask the user to set the store code in Business Profile or to give you the place id. Do not match by name or address yourself.
