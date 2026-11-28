---
name: mlseo-write-local-content
description: Write or repair the local text for a location (local_intro) or a service at a location (local_note) in a multi-location-seo site. Use when the check reports content/thin-location or content/near-duplicate, or when a new location needs its paragraph.
---

# Write local text

The local text is the reason a location page deserves to be indexed. It must be true, specific to that one place, and supplied by someone who knows it.

## The rule that matters

**Only write facts the user gave you or that are in the data.** Do not invent a neighbourhood detail, a landmark, a staff member, a founding year, a parking arrangement or a customer story. An invented local detail is worse than a held page.

If you do not have enough facts for 40 words, stop and ask. Useful questions to send the location's manager:

- What is on either side of you, and what would someone look for to find the door?
- What do people mostly come to this location for, compared with the others?
- What do you have that the other locations do not (equipment, a specialist, space, languages spoken)?
- Is there anything regular that happens here (a weekly event, seasonal work)?
- Where do people park or lock a bike, and what is the nearest transit stop?

## Writing it

- 40 to 90 words for `local_intro`. 40 to 80 for an offering's `local_note`.
- Start with the most specific fact, not with the brand name or "Welcome to".
- Plain sentences. No "nestled", "vibrant", "proud to serve", "your trusted", "look no further".
- Do not list the services; the page already lists them.
- Do not repeat the address, phone or hours; the page already shows them, and they would then exist in two places.
- Put getting-there facts in `directions` and `parking`, not in the intro.
- A `local_note` says what is different about the service at this location: equipment, turnaround, a specialism, a limit. If nothing is different, leave it empty. The pair then has no page of its own, which is correct.

## What the check does

It masks the location's name, city, neighbourhood, region and street, then compares every text with every other. Reusing a paragraph with the name changed is reported as `content/near-duplicate` and both pages are held. Rewording a shared template sentence by sentence usually still fails. Write from the facts instead.

## After writing

1. Run `npm run check`. The thin or duplicate finding for that row should be gone.
2. Show the user the text and say which facts each sentence rests on, so they can confirm it before it is published.
