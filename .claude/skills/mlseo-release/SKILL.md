---
name: mlseo-release
description: Prepare and verify a release of a multi-location-seo site. Use before deploying, after data changes, or when asked whether the site is ready to publish.
---

# Release

## Before the build

1. If the data lives in remote sources, run `npm run mlseo pull`.
2. Run `git diff` on the data folder and read it. Tell the user in plain words what changed: which locations, which facts.
3. Check that `SITE_URL` or `site.baseUrl` is the public address of the site being released, not a staging or example address.

## Build

Run `npm run build`. It must end with the audit line showing 0 errors. If it does not, use the `mlseo-fix-findings` skill and do not deploy.

## Read the plan

Run `npm run plan` and report:

- pages that are new, and pages that disappeared since the last release
- every held page and its reason
- every redirect

A page that disappears without a redirect will return 404. Closing a location should always come with `redirect_to`.

## Deploy

Deploy only when the user asks. The output is `dist/`. Host settings are in `docs/deploy.md`.

## After the deploy

1. Open two or three changed pages on the live site and confirm the new facts are there.
2. `npm run mlseo indexnow` if the user has an IndexNow key.
3. `npm run mlseo gbp diff` if they sync Business Profile, and report any difference the release created. Do not push without being asked.
4. Suggest `npm run mlseo index-status` a few days later to see whether new pages were indexed.
