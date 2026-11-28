# Titles, templates and components

## Title, heading and description patterns

Set under `templates` in `mlseo.config.ts`. Each page type has a `title`, an `h1` and a `description`. Text in `{braces}` is filled in per page. An unknown token is an error, so a typo cannot reach a live title.

| Token | Available on | Value |
| --- | --- | --- |
| `{brand}`, `{tagline}`, `{brandDescription}` | every page | From `brand.json` |
| `{category}`, `{Category}` | every page | The category noun, lower-case and capitalised |
| `{locationCount}` | every page | Live locations in the whole site, or in the region, city or service the page is about |
| `{serviceCount}` | every page | Number of services |
| `{region}`, `{regionName}` | region, city, location, service at location | `BC`, `British Columbia` |
| `{cityList}` | region | "North Vancouver, Vancouver and Victoria" |
| `{city}` | city, location, service at location | |
| `{locationList}` | city | "Kitsilano and Mount Pleasant" |
| `{location}`, `{street}` | location, service at location | Short location name, street address |
| `{phone}`, `{hoursToday}` | location | Formatted phone; a sentence such as "Open Monday to Friday 9 am to 6 pm." |
| `{service}`, `{serviceSummary}` | service, service at location | |

Descriptions longer than `quality.description.max` are shortened to whole sentences where possible.

Example: a dental group that wants the city first.

```ts
templates: {
  location: {
    title: "{Category} in {city} | {brand} {location}",
    h1: "{brand} {location}",
    description: "{brand} {location}, {street}, {city}. {hoursToday} Call {phone}.",
  },
},
```

## Changing the layout

Templates are in `src/templates/`, one per page type. They are ordinary Astro components. Colours, spacing and type are set with the variables at the top of `src/styles/site.css`.

Two rules keep the checks meaningful:

1. **Get links from the engine.** Use `servicesAt`, `nearbyLocations`, `locationsOffering`, `regionGroups` and `breadcrumbs` from `engine/links.ts` and render what they return. The audit fails with `built/planned-link-missing` if a template drops a planned link.
2. **Print facts from the record.** The structured data is written from the same location record. If a template stops showing the phone number, the audit fails with `built/schema-not-visible`, because markup may only repeat what a visitor can read.

You may add anything else: photos, maps, review widgets, forms.

## Adding a page type

1. Add the family name to `PageFamily` in `engine/types.ts`.
2. In `engine/plan.ts`, decide when the page exists and call `add(...)` with its id, path and template values. Give it an eligibility rule and record a `skipped` entry when the rule says no.
3. In `engine/links.ts`, add its breadcrumbs and its outgoing links in `contentLinks`, and link to it from at least one existing page type.
4. In `engine/jsonld.ts`, add its structured data.
5. Add a template in `src/templates/` and a line in `src/pages/[...path].astro`.
6. Add a test in `test/plan.test.ts` for the eligibility rule.

A page type should answer a question the existing pages do not. "Service in city" pages for cities where you have no location are the usual request, and the usual way to get a site treated as spam.

## Other languages

Set `site.locale` (for example `fr-CA`). It controls `<html lang>`, date and price formatting. The fixed words in the templates ("Hours", "Get directions") are plain text in `src/`; translate them there. The kit builds one language per site.
