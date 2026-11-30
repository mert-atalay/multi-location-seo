# Using the kit with a website you already have

You do not have to let this kit build your site. If your location pages live in WordPress, Webflow, Shopify or anything else and are staying there, use the kit as the place the facts are kept and as the check that the live site still agrees with them.

Everything except the page builder works the same in this mode: the Business Profile sync, the rank grid, listing health and index monitoring.

## 1. Tell it where your pages are

In `mlseo.config.ts`:

```ts
live: { locationUrl: "https://www.example.com/locations/{slug}/" },
```

`{slug}` and `{id}` are replaced from each row. Set each row's `slug` to match the URL your site already uses.

## 2. Audit the live pages

```sh
npm run mlseo live
```

It fetches each location's page once and writes `reports/live.md`. For every page it checks:

| Check | Code |
| --- | --- |
| The page answers with status 200 | `live/unreachable` |
| The street address, postal code and phone number in the data are visible on the page | `live/fact-not-visible` |
| The page is not marked `noindex` | `live/noindex` |
| The canonical link names the page itself | `live/canonical` |
| There is one `h1` | `live/h1-count` |
| There is structured data with an address | `live/schema-missing` |
| Its phone, street, city and postal code match the data | `live/schema-mismatch` |
| Its coordinates are within 300 metres of the data's | `live/schema-mismatch` |
| Its opening hours match the data, day by day | `live/schema-hours` |

The command exits with an error status when a page disagrees with the data, so it can run on a schedule and alert you.

It only reads. It sends one request per location and identifies itself as `multi-location-seo live audit`.

The same run reads the site's `robots.txt` and `llms.txt` once and reports on AI search: crawlers that cannot reach the location pages, pages marked `nosnippet`, and pages with no sentence an assistant could quote. Those findings start with `ai/` and are explained in [ai-search.md](ai-search.md#on-an-existing-website).

## 3. Fix what it finds

For each difference, first find out which side is right. If the page is right, correct the row. If the row is right, correct the page, in whichever way you normally edit your site.

To get the exact values and markup for a location:

```sh
npm run mcp
```

starts the MCP server described below, or read `engine/jsonld.ts`, which produces the structured data.

## Optional: let an assistant prepare the changes

This part is optional. Nothing above needs it.

An AI assistant that speaks the [Model Context Protocol](https://modelcontextprotocol.io) can do the comparing and drafting for you, if it has two connections:

1. **This kit's server**, for the approved facts. It is read-only.
2. **A connection to your website's system**, for preparing the change. This one is yours to choose, and it has to match your backend.

| Your site runs on | Use |
| --- | --- |
| WordPress | A WordPress MCP server. [wordpress-content-mcp](https://github.com/mert-atalay/wordpress-content-mcp) is a companion project that reads through the WordPress REST API and can only save drafts, so a person still publishes. Any other WordPress MCP server you already trust works too. |
| Webflow, Shopify, Contentful, Sanity and others | The MCP server your platform or its community provides |
| A custom system | Your own connection, or none: use the report and edit by hand |

### What this kit's server offers

| Tool | Returns |
| --- | --- |
| `list_locations` | Every live location with its id, status and page |
| `get_location` | One location's address, phone, hours, holiday hours, services, local text, the title and description its page should have, and the structured data to publish |
| `get_page` | Any planned page by path: title, heading, description, structured data, links |
| `plan` | What is built, held and skipped, and the redirects |
| `check` | The findings from the data checks |
| `audit_live_page` | The live audit for one location |

None of them writes anything, anywhere.

### Setting it up

Register both servers with your assistant. For Claude Code, a `.mcp.json` in this folder (see `.mcp.json.example`):

```json
{
  "mcpServers": {
    "mlseo": {
      "command": "npx",
      "args": ["tsx", "cli/mcp.ts"]
    },
    "wordpress-content": {
      "command": "node",
      "args": ["/absolute/path/to/wordpress-content-mcp/dist/index.js"],
      "env": {
        "WP_BASE_URL": "https://www.example.com",
        "WP_USERNAME": "an-editor-account",
        "WP_APP_PASSWORD": "set this in your own environment, not in a committed file"
      }
    }
  }
}
```

Replace the second block with whatever matches your backend. Keep real credentials out of any file you commit.

### A session that works

> Audit the Kitsilano location's live page. For anything that disagrees with the data, show me the difference, then prepare a draft of the corrected page in WordPress. Do not publish.

The assistant calls `audit_live_page`, then `get_location` for the correct values, then uses your WordPress connection to save a draft. You review and publish. Afterwards, `npm run mlseo live -- --location van-kits` confirms the page agrees.

The skill `mlseo-update-existing-site` in `.claude/skills/` gives an assistant these steps and the rules that go with them.

### Rules worth keeping

- Give the website connection the least access that works. Draft-only is ideal. An account that can publish is rarely needed.
- A person publishes.
- Facts are corrected in the data folder first, then on the page. Never the other way round, or the next audit will report the page as wrong.
