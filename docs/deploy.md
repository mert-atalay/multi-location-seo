# Deploying

The build output is a folder of static files in `dist/`. Any static host works.

## Settings for every host

| Setting | Value |
| --- | --- |
| Build command | `npm run build` |
| Output folder | `dist` |
| Node version | 22 or newer |
| Environment | `SITE_URL` (your public origin, no trailing slash), and `INDEXNOW_KEY` if you use IndexNow |
| Time zone | Set `site.timeZone` in `mlseo.config.ts`. Build services usually run in UTC. |

Values can also be kept in a `.env` file next to `package.json`; real environment variables take precedence over it.

Use `npm run build`, not `astro build`. Both refuse to build when the data has errors, but only `npm run build` also audits the result and fails the deploy when the built pages disagree with the plan.

## Redirects for closed locations

The build writes `dist/_redirects`, which Netlify and Cloudflare Pages read as it is.

On Vercel, copy the same rules into `vercel.json`. The function `vercelRedirects` in `engine/output.ts` produces them in Vercel's format.

On other hosts, turn the lines of `dist/_redirects` into your server's redirect rules. Each line is `from to 301`; a `from` ending in `*` covers everything under that path.

## A release routine

```sh
npm run mlseo pull        # if the data lives in a sheet
git diff data/            # read what changed
npm run build             # check, build, audit
# deploy dist/
npm run mlseo indexnow    # tell Bing and others what changed
npm run mlseo gbp diff    # see whether the listings still agree
```

Weekly or monthly:

```sh
npm run mlseo index-status
npm run mlseo listings
```

## Continuous integration

`.github/workflows/ci.yml` runs the type check, the tests and a full build on every push. To publish from CI, add your host's deploy step after `npm run build` and provide `SITE_URL` as a variable.

Two state files let the scheduled commands continue between runs: `.mlseo/index-status.json` and `.mlseo/indexnow.json`. Commit them from the job that runs those commands, or store them in your CI cache.

## Staging

Set `SITE_URL` to the staging address for staging builds, so canonicals and the sitemap point at the site being served. To keep a staging site out of search entirely, protect it with a password at the host. A `noindex` on every page is easy to forget to remove.
