# AI search

People now ask an assistant "where can I get my bike fixed near Kitsilano on a Sunday" and get one or two names back, not ten links. This guide covers what the kit does about that for a business with many locations, and what it leaves alone.

The short version: an assistant can only recommend a location it can reach, read and tell apart from the others. So the kit makes sure crawlers are let in, states each location's facts as sentences, ties each location to its profiles elsewhere, offers a clean text copy of every page, and lets you measure whether assistants name your locations.

- [Crawler access](#crawler-access)
- [The answer paragraph](#the-answer-paragraph)
- [Profiles elsewhere](#profiles-elsewhere)
- [Text copies for assistants](#text-copies-for-assistants)
- [The AI answer check](#the-ai-answer-check)
- [On an existing website](#on-an-existing-website)
- [What is left out, and why](#what-is-left-out-and-why)

## Crawler access

AI companies run three kinds of crawler, and blocking one kind is not the same as blocking another.

| Kind | What it does | If you block it |
| --- | --- | --- |
| Search | Builds the index the assistant searches | Your pages cannot be found or cited by that assistant |
| User | Fetches one page because a person asked about it | The assistant cannot open the page for that person. OpenAI and Perplexity say theirs may not follow `robots.txt`, since a person started the request |
| Training | Collects text to train models | Nothing changes in AI search. This is a choice about training data |

The crawlers the kit knows, each checked against its operator's own documentation in November 2026:

| Operator | Search | User | Training |
| --- | --- | --- | --- |
| OpenAI | `OAI-SearchBot` | `ChatGPT-User` | `GPTBot` |
| Anthropic | `Claude-SearchBot` | `Claude-User` | `ClaudeBot` |
| Perplexity | `PerplexityBot` | `Perplexity-User` | |
| Google | `Googlebot` (also feeds AI Overviews and AI Mode) | | `Google-Extended` |
| Microsoft | `Bingbot` (also feeds Copilot) | | |
| Apple | `Applebot` | | `Applebot-Extended` |
| Meta | `meta-webindexer` | | `meta-externalagent` |
| DuckDuckGo | | `DuckAssistBot` | |
| Amazon | `Amazonbot` | | |
| Common Crawl | | | `CCBot` |

`Google-Extended` and `Applebot-Extended` are not crawlers. They are names `robots.txt` can use to opt out of training while the normal crawler keeps working for search. Amazon uses one crawler for both answering and, it says, possibly training; it is listed under search so that turning training crawlers away never removes a site from Alexa.

The list is in [`engine/aiCrawlers.ts`](../engine/aiCrawlers.ts). Names change, so check the operators' pages before a decision rests on it.

**What the kit writes.** The generated `robots.txt` allows everything by default. Two options in `mlseo.config.ts` change it:

```ts
ai: {
  // Turn away training crawlers. Search and user crawlers are never blocked by this.
  training: "disallow",
  // A Content-Signal line: what fetched content may be used for.
  contentSignal: "search=yes, ai-input=yes, ai-train=no",
},
```

[Content Signals](https://contentsignals.org/) are a declaration, not a lock. The three keys are `search` (an index with links and short excerpts), `ai-input` (content given to a model to answer a question) and `ai-train`. A business that wants to be recommended by assistants wants `ai-input=yes`.

**What the kit checks.** The build audit fails if the built `robots.txt` keeps any search or user crawler from any indexable page (`built/robots-blocks-search`). `npm run mlseo live` reads the `robots.txt` of your existing site and reports each search or user crawler that cannot reach your location pages (`ai/crawler-blocked`). Blocked training crawlers are listed once as a note, because that may be deliberate.

A common cause on older sites is a rule copied from a blog post years ago, or a security plugin or CDN setting that blocks "AI bots" as one group. Some of those blocks happen at the firewall and never appear in `robots.txt`; this check cannot see them. If an assistant's search never shows your pages and `robots.txt` is clean, ask whoever runs your CDN.

## The answer paragraph

An address block and an hours table are easy for a person to scan. An assistant answering a question quotes or paraphrases sentences, and those two blocks contain none.

So every location page states its facts once more as plain sentences, directly under the heading:

> Northbound Cycle Kitsilano is a bike shop at 2186 Larkspur Street, Vancouver, BC V6K 2H4, in the Kitsilano area. It is open Monday to Friday 9 am to 7 pm, Saturday 9 am to 6 pm, Sunday 10 am to 5 pm. Services at this location: Tune-ups and repairs, Bike fitting and Rentals. The phone number is (604) 555-0142.

Nobody writes this. `locationAnswer` in [`engine/answer.ts`](../engine/answer.ts) builds it from the same row as the address box, so it cannot drift from it. It names the business in full, so it still makes sense when lifted out of the page. A location that is not open yet says when it opens; one that is temporarily closed says so and gives no hours. Service names appear exactly as you wrote them. The sentences are in English, like the rest of the templates; for another language, translate them in `locationAnswer`.

The same text is the `description` in the location's structured data, the first paragraph of its Markdown copy, and the `answer` field the MCP server returns from `get_location`.

It does not replace the local paragraph. The answer paragraph is the facts every location has. The local paragraph is what only this location has, and it is still what keeps the page from being held as thin.

Questions on the page follow the same idea. Write each question in `faqs.csv` the way a customer would ask it, and make each answer complete without the question: "Yes, every Northbound Cycle shop repairs e-bikes" rather than "Yes, we do".

## Profiles elsewhere

Assistants decide which business a page is about, and whether to trust it, partly by finding the same business described the same way in other places. Two fields carry those links.

**The brand's profiles** go in `sameAs` in `brand.json`: the official social profiles, and a Wikipedia or Wikidata page if one exists. They are linked in the footer of every page and stated in the organisation's structured data.

**Each location's own profiles** go in the `profiles` column of `locations.csv`, separated by semicolons, each a full `https://` address: its page on Apple Maps, Bing Places, Yelp, Facebook, or whichever directories matter in your trade. They appear on the location page under "Also on" and in that location's structured data as `sameAs`. The Google listing is already linked through `place_id`.

The check reports a profile used by two locations, and a brand page listed as a location's profile (`data/duplicate-profile`). Both tell a reader that two different places are the same place. Two links that differ only in the part after `?` count as different, because Apple Maps, Bing and Facebook identify the place there.

`npm run mlseo entity` needs no key. It looks the brand name up on Wikidata, shows whether any matching entry is in your `sameAs`, and counts how many locations list their own profiles. Most local businesses have no Wikidata entry and do not need one. Open a match and confirm it is your business before you add it.

The profiles matter for a second reason: they are often what the assistant read. The answer check below shows which websites the answers came from. If those are directories where half your locations are missing or out of date, that is the work to do.

## Text copies for assistants

The build writes three plain-text files for language models. All of them come from the page plan. A page that is held back from search gets no copy, is not listed, and is not linked from any of the three.

| File | What it is |
| --- | --- |
| `/llms.txt` | A map of the site: services and locations, each with address, phone and hours on one line. Follows the [llms.txt proposal](https://llmstxt.org/). |
| `/llms-full.txt` | Every indexable location in one Markdown file: hours, holiday hours, services with prices, directions and questions. |
| `/locations/<slug>/index.html.md` | The Markdown copy of one location page. The page links to it with `<link rel="alternate" type="text/markdown">`. |

Set `ai.markdown: false` to write only `llms.txt`.

Be realistic about these. No large search engine has said it reads `llms.txt`, and the proposal is not a standard. The files cost nothing to produce, they are always in step with the pages, and an assistant that is pointed at one gets clean facts instead of a page it has to strip. That is the whole case for them.

## The AI answer check

`npm run answers` asks an assistant the questions a customer would ask near each location, with web search turned on, and records what came back. It is the [rank grid](local-seo.md#the-rank-grid)'s counterpart for AI search.

```sh
npm run answers -- --demo                       # synthetic answers, no key, shows the report
npm run answers -- --dry-run                    # how many billed questions a run would ask
npm run answers -- --location van-kits          # one location
npm run answers -- --engine openai,perplexity --runs 3 --yes
```

For every answer it records:

- **Was this location named?** By its phone number, by the brand together with its street, or by the brand with the location's name beside it. Spelling differences such as "St." for "Street" or a missing accent do not matter. A street with no mention of the brand does not count, because a rival in the same building has the same one.
- **Was a sister location named instead?** In a city with three branches, the assistant may send someone asking about one area to a branch in another.
- **Was the brand named with no location**, or not at all?
- **Which websites did the answer use**, and was one of them your own site, or this location's own page?

The report, `reports/answers.md`, gives the share per assistant and per location, the most-used source websites across all answers, and the start of every answer that did not name the location. A committed example made with `--demo` is in [example-answers.md](example-answers.md).

**The questions** are in `mlseo.config.ts` under `answers.prompts`. The defaults are "Which {category} would you recommend in {area}?" and "Where can I get {service} in {area}?". Replace them with what your customers type. Two or three are enough.

**The assistants.** Each needs its own key in `.env`. Setup is in [adapters.md](adapters.md#ai-answer-check).

| `--engine` | Asks | Key |
| --- | --- | --- |
| `openai` | OpenAI's Responses API with web search, the system behind ChatGPT search | `OPENAI_API_KEY` |
| `perplexity` | Perplexity's Agent API with web search | `PERPLEXITY_API_KEY` |
| `gemini` | Gemini with Grounding with Google Search | `GEMINI_API_KEY` |

**Read the result as a sample.** The same question gets a different answer each time it is asked, and the API is not the consumer app: the app knows who is asking, where they are and what they asked before. A location named in 1 of 2 answers is not "50% visible". Use `--runs` to ask each question several times, compare runs a month apart, and pay more attention to the patterns than to any one number: a location that is never named, a sister that is always named instead, a directory that every answer cites and where you are missing.

**It costs money.** Each question is billed by the provider for the model and usually for the search. The command prints the number of questions first and stops above 40 unless you add `--yes`.

**When a question fails.** A question that returns an error or an empty reply is listed in its own section of the report and is not counted as "not named". The answers already received are kept. After three failures in a row the run stops, so a wrong key or an outage is not paid for forty times. Only a complete run over every location is saved as the figure the next run is compared with.

## On an existing website

If your pages live on WordPress or another system, `npm run mlseo live` covers the AI side for them too. Besides comparing each page with the data, it reports:

| Code | What it means |
| --- | --- |
| `ai/crawler-blocked` | `robots.txt` keeps a search or user crawler away from the location pages |
| `ai/robots-unreadable` | `robots.txt` answered with an error. Crawler access is unknown, and Google treats a `robots.txt` that keeps failing as a block on the whole site |
| `ai/training-blocked` | Which training crawlers are blocked. A note, not a problem |
| `ai/content-signal` | The Content-Signal line found, or what is wrong with it |
| `ai/nosnippet` | A page carries `nosnippet` or `max-snippet:0`, in a tag or a response header. Google then will not quote it in AI Overviews or AI Mode either |
| `ai/no-answer-passage` | No paragraph or list item outside the footer states the location's street and city in a sentence |
| `ai/no-llms-txt` | The site has no `llms.txt` |

The audit reads the HTML the server sends, without running JavaScript, because that is what most AI crawlers do. If `live/fact-not-visible` fires for a page that looks correct in a browser, the address or phone is being added by JavaScript and those crawlers never see it.

To fix a missing answer paragraph, take the `answer` that `get_location` returns from the MCP server and place it on the page as it is. `dist/llms.txt` and `dist/llms-full.txt` from a build can be uploaded to the root of any site.

## What is left out, and why

- **No "AI visibility score".** There is no public evidence for how any assistant weighs its sources, so a single number out of 100 would be invented. The kit reports things that can be checked: a crawler is blocked or it is not, a location was named or it was not.
- **No target word counts or "optimal passage length".** The answer paragraph is as long as the facts need.
- **No review stars in the markup.** Google does not show stars for a business's own reviews of itself, so the markup would do nothing.
- **No scanning of forums and social sites for mentions.** Those sites block automated reading, so a tool that claims to do it mostly builds search links. The answer check gives a better version of the same information: the sources assistants really used.
- **No content written for you.** The answer paragraph is assembled from your facts. Everything else on the page still has to come from someone who knows the location.

## Further reading

- Google: [AI features and your website](https://developers.google.com/search/docs/appearance/ai-features)
- OpenAI: [crawlers](https://developers.openai.com/api/docs/bots). Anthropic: [crawlers](https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler). Perplexity: [crawlers](https://docs.perplexity.ai/guides/bots)
- [contentsignals.org](https://contentsignals.org/) and [llmstxt.org](https://llmstxt.org/)
- [geo-seo-claude](https://github.com/zubair-trabzada/geo-seo-claude), a set of Claude Code skills that audits any single website for AI search. Its checklists for crawler access, `llms.txt` and `sameAs` links informed what this kit checks. Use it when you want a one-off audit of a site you do not manage with this kit.
