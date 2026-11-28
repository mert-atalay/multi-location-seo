---
name: mlseo-fix-findings
description: Work through the findings from `npm run check` or `npm run build` in a multi-location-seo site. Use when the check reports errors or warnings, a build is blocked, or the audit fails.
---

# Fix findings

1. Run `npm run check` and read `reports/check.md`. After a build, also read `reports/audit.md`.
2. Fix errors first; they block the build. Every finding names a file and row, or a page, and most carry a fix.
3. Look up any code you do not recognise in `docs/how-it-works.md` under "Finding codes".

## Who can fix what

| Code starts with | Where the fix is | Can you fix it alone? |
| --- | --- | --- |
| `data/` | The data folder | Format problems (dates, phone format, slugs, duplicate ids): yes. A missing or doubtful fact: ask the user. |
| `content/placeholder` | The data folder | No. Ask for the real value, or empty the field. |
| `content/thin-…`, `content/near-duplicate` | The data folder | Only with facts from the user. Use the `mlseo-write-local-content` skill. |
| `content/stale-facts` | The data folder | No. Someone must confirm the row. Never change `verified_on` or `review_by` just to clear the warning. |
| `page/` | Titles in `mlseo.config.ts`, or names and slugs in the data | Yes. |
| `links/` | `links` settings in `mlseo.config.ts` | Explain the trade-off and let the user choose. An isolated location with few links is often acceptable. |
| `built/` | A template in `src/` | Yes. It means a template no longer renders what the plan or the structured data says. Fix the template, not the check. |
| `listing/` | The data or the Google listing | No. Ask which side is right. |

## Do not

- Lower a threshold, switch a policy to `warn`, or delete a check to make a finding disappear, unless the user asks for that change and understands it.
- Remove a row to get rid of its errors.
- Edit files in `dist/` or `reports/`; both are generated.

## Finish

Run `npm run build`. Report what you fixed, what is still open, and what needs a decision or a fact from the user.
