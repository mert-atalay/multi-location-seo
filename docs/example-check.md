# Pre-build check: Northbound Cycle

Checked on 2026-11-28. 13 live locations, 5 services, 40 pages planned.

**0 errors, 1 warning, 1 note.** The build can go ahead.

## Findings

### Warnings (1)

| Check | Where | What | Fix |
| --- | --- | --- | --- |
| `content/stale-facts` | locations row 8 (edm-strath) | The facts were due for review on 2026-10-31 (last confirmed 2026-04-28). | Confirm hours, phone, address and services with the location, then update verified_on and review_by. |

### Notes (1)

| Check | Where | What | Fix |
| --- | --- | --- | --- |
| `content/expired-announcement` | locations row 6 (cal-belt) | The announcement ended on 2026-07-12 and is no longer shown. | Clear the announcement fields when convenient. |

## Page plan

| Family | Built | In the index | Held |
| --- | ---: | ---: | ---: |
| Home | 1 | 1 | 0 |
| Location finder | 1 | 1 | 0 |
| Region hubs | 4 | 4 | 0 |
| City hubs | 4 | 4 | 0 |
| Location pages | 13 | 12 | 1 |
| Services index | 1 | 1 | 0 |
| Service pages | 5 | 5 | 0 |
| Service at location | 11 | 11 | 0 |
| **Total** | **40** | **39** | **1** |

### Held pages

Built for visitors, marked noindex and left out of the sitemap until the reason is fixed.

| Page | Why |
| --- | --- |
| /locations/seattle-capitol-hill/ | not open yet (opens 2027-02-01) |

### Pages not built

Combinations the data allows but that would have nothing of their own to say.

| Family | Count | Why | Examples |
| --- | ---: | --- | --- |
| Region hubs | 1 | Only 1 location; a hub would repeat that location's page. | Oregon |
| Service at location | 26 | No local note, so the page would only repeat the service page. The service is listed on the location page instead. | Tune-ups and repairs at Kitsilano, Bike fitting at Kitsilano, Wheel building at Mount Pleasant, ... |
| Service at location | 2 | The location is not open yet. | E-bike service at Capitol Hill, Tune-ups and repairs at Capitol Hill |

### Redirects

| From | To | Why |
| --- | --- | --- |
| /locations/burnaby-burnaby-heights/ | /locations/vancouver-mount-pleasant/ | Burnaby Heights closed; sent to Mount Pleasant |
| /locations/burnaby-burnaby-heights/* | /locations/vancouver-mount-pleasant/ | Burnaby Heights closed; sent to Mount Pleasant |

## Internal links

317 links in page content across 40 pages, not counting the header and footer.

| Clicks from home | Indexable pages |
| ---: | ---: |
| 0 | 1 |
| 1 | 11 |
| 2 | 27 |

Pages with the fewest content links pointing at them:

| Page | Links in | Links out | Clicks from home |
| --- | ---: | ---: | ---: |
| /locations/calgary-beltline/tune-ups-and-repairs/ | 2 | 6 | 2 |
| /locations/calgary-bridgeland/e-bike-service/ | 2 | 6 | 2 |
| /locations/ottawa-hintonburg/tune-ups-and-repairs/ | 2 | 6 | 2 |
| /locations/portland-alberta-arts/wheel-building/ | 2 | 6 | 2 |
| /locations/seattle-fremont/tune-ups-and-repairs/ | 2 | 7 | 2 |
| /locations/toronto-leslieville/e-bike-service/ | 2 | 7 | 2 |
| /locations/toronto-the-junction/wheel-building/ | 2 | 6 | 2 |
| /locations/vancouver-kitsilano/rentals/ | 2 | 6 | 2 |
