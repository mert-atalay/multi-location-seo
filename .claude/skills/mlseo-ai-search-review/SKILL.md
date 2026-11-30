---
name: mlseo-ai-search-review
description: Check whether AI assistants can reach, read and recommend the locations of a multi-location-seo site, and turn the result into a short list of actions. Use when asked about AI search, AI Overviews, ChatGPT, Perplexity or Gemini visibility, GEO or AEO, llms.txt, AI crawlers in robots.txt, or why an assistant recommends a competitor or a different branch.
---

# Review AI search

Work through the three questions in order. Each one is pointless until the one before it is answered. Background for every step is in `docs/ai-search.md`.

## 1. Can the crawlers get in?

- Site built by this kit: `npm run build`. The audit fails with `built/robots-blocks-search` if a search crawler is shut out.
- Existing website: `npm run mlseo live`. Read the `ai/` findings in `reports/live.md`.

| Finding | What to tell the user |
| --- | --- |
| `ai/crawler-blocked` | Name the crawler and the product that depends on it. Ask whether the block is deliberate before suggesting its removal |
| `ai/robots-unreadable` | `robots.txt` itself is failing. This comes before everything else: Google treats a `robots.txt` that keeps failing as a block on the whole site |
| `ai/training-blocked` | A choice about training data. It does not affect AI search. Do not suggest changing it |
| `ai/nosnippet` | Google will not quote the page in AI Overviews or AI Mode. Ask whether that is intended |
| `live/fact-not-visible` on a page that looks right in a browser | The fact is added by JavaScript, which most AI crawlers do not run |

A clean `robots.txt` does not prove access. A CDN or security plugin can block AI crawlers without touching it. If the user says an assistant never shows their pages, tell them to ask whoever runs the CDN or firewall.

## 2. Is there something to quote, and is it clear which business it is?

- `ai/no-answer-passage`: the page has no sentence stating where the location is. The fix is the `answer` from the `get_location` tool, placed on the page as written. Do not rewrite it and do not add facts to it.
- `npm run mlseo entity` (free): shows the brand's `sameAs` list, any Wikidata entry with the brand's name, and which locations have no `profiles`.
- For a missing profile, ask the user for the URL. Never guess or construct a profile URL, and never add a Wikidata entry to `sameAs` until the user has opened it and confirmed it is their business.

## 3. Do assistants name the locations?

1. `npm run answers -- --dry-run` prints how many billed questions a run would ask. Tell the user the number before running anything that costs money.
2. Run only what was asked for. One location: `npm run answers -- --location <id>`. Use `--runs 3` when the user wants a steadier figure.
3. If the default questions do not sound like the user's customers, ask the user for two or three real ones and put them in `answers.prompts`. Do not invent a list.
4. `--demo` produces made-up answers. Never present demo output as a finding about the real business.

Read `reports/answers.md` in this order:

1. **Never named.** A location named in none of its answers. Check step 1 and 2 for that location first, then its Google listing (`npm run mlseo listings`).
2. **A sister named instead.** Check that the two locations' pages and listings say clearly which area each one serves. The local paragraph and the neighbourhood field are where that is said.
3. **Where the answers came from.** The table of most-used websites. For each directory or review site near the top, ask the user whether every location is listed there with the right address, phone and hours. Those listings are what the assistant read.
4. **Own site never a source.** Normal for a small business. Raise it only when steps 1 and 2 found a fault.

## Do not

- Give a "visibility score" or a percentage as if it were a measurement. Say "named in 2 of 6 answers on this run".
- Promise that a change will make an assistant recommend a location.
- Recommend writing text aimed at assistants that a customer would find odd to read: keyword lists, repeated questions, or claims such as "the best in the city".
- Recommend review stars in the markup, or pages for places with no location.
- Compare a real run with a demo run, or one assistant's share with another's.

## Report back

Give the user: whether anything blocks the crawlers, which locations were never named, which outside websites the answers leaned on and where the business is missing from them, and what the check cannot tell them (it samples an API, which is not the same as what one customer sees in an app).
