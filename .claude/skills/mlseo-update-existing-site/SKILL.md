---
name: mlseo-update-existing-site
description: Bring location pages on an existing website (WordPress, Webflow, Shopify or another system) into agreement with the data in a multi-location-seo project. Use when the site is not built by this kit, when `npm run mlseo live` reports differences, or when asked to update location pages through a CMS connection.
---

# Update pages on an existing website

The data folder is the source of truth. The website is brought to it, never the other way round.

## What you need

- This project's MCP server (`mlseo`), or the command line. It is read-only.
- Optional: a connection to the user's website system. It must match their backend (a WordPress MCP server for WordPress, the platform's own for others). If there is none, do the read-only steps and hand the user a list of edits to make by hand.

Check which tools you actually have before promising anything. Do not ask the user for passwords or keys in the chat.

## Steps

1. **Find the differences.** Call `audit_live_page` for the location, or run `npm run mlseo live` for all of them and read `reports/live.md`.
2. **Decide each difference.** For every one, ask the user which side is right unless it is obvious from the data's `verified_on` date and the user has told you the data is current.
   - The page is right: stop. The row must be corrected first (`mlseo-add-location` skill), then run the audit again.
   - The data is right: continue.
3. **Get the exact values.** Call `get_location`. Use its address, phone, hours, holiday hours and structured data exactly as returned. Do not reformat a phone number, reword an address or adjust a time.
4. **Read the current page** through the website connection, so you change only what differs and keep everything else.
5. **Prepare the change as a draft** when the connection allows drafts. Change:
   - the visible facts that were wrong
   - the structured data, replacing the old block with the one from `get_location` so there is one description of the business on the page, not two
   Leave design, other copy and unrelated blocks alone.
6. **Show the user** what will change, old value and new value, and where the draft is.
7. **The user publishes.** Publish yourself only if they ask you to in this conversation and the connection permits it.
8. **Confirm.** After the page is live, call `audit_live_page` again. Report the result, including anything still different.

## Rules

- Never write a fact that `get_location` did not return.
- Never add review stars or ratings to the markup.
- If a page already has structured data from a plugin, do not add a second block that says the same thing differently. Either correct the plugin's settings or tell the user that is where the fix belongs.
- One location at a time until the first has been confirmed live. Then batches are fine.
- If the audit reports `live/unreachable`, the URL pattern or the slug is wrong. Fix `live.locationUrl` or the row's `slug`; do not create a new page.
