# TG-504: keep zone fare tests offline

Scope is limited to `packages/api/src/services/__tests__/ride.test.ts` and this note.
Keep pricing, migrations, the 5 s timeout and the separate TG-503 and weather work unchanged.

1. Intercept fetch locally and block sockets. Compare immediate rejection with a delayed
   OSRM rejection under the same filter. Check the stop warning separately.
2. Make the route mocks local by default, retain explicit route fixtures and isolate
   zone quotes from earlier mocks and the module's 20 s cache. Guard against hidden
   transport calls. Keep the floor, delivery, rounding, variant and shared-read assertions.
3. Run the original filter three times, the zone group, shuffled cases and the full file
   with the guard in place. Check API types and review the diff for price changes.

## Controlled reproduction

Windows, Node 24.12.0, Vitest 4.1.0, master `5cc67c04d`. Run from `packages/api`.
This base excludes TG-503, so the case counts differ from its review.

```sh
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts -t "FX|wait|stop|route" --maxWorkers=1 --no-cache
```

For the baseline, preload a temporary CommonJS file in the Vitest process and its
workers with `NODE_OPTIONS=--require=<absolute-path>`. Run once with `delayMs = 0`,
then with `delayMs = 5500`. Both runs prevent external requests.

```js
const delayMs = 0
require('node:net').Socket.prototype.connect = function () { throw new Error('offline') }
globalThis.fetch = async (url) => {
  const host = new URL(String(url)).hostname
  process.stderr.write('intercepted ' + host + '\n')
  if (host === 'router.project-osrm.org' && delayMs) {
    await require('node:timers/promises').setTimeout(delayMs)
  }
  throw new TypeError('offline probe')
}
```

The old mocks called the real route functions. With no Mapbox token, `fetchRoute`
falls through to `fetchRouteOSRM` in `packages/utils/src/geo.ts`. Its abort timer
allows 8 s. The quote awaits the route alongside its mocked pricing reads.
Immediate rejection let all 56 tests pass despite four OSRM attempts. Delaying only
OSRM reproduced three 5 s timeouts, with the other 53 passing.

| Case | Elapsed | Fetches with the new guard before fixing the mocks |
| --- | ---: | ---: |
| Three home cards sharing a route | 5019 ms | 1 |
| Discount crossing the zone floor | 5008 ms | 2 |
| Discount without a zone minimum | 5004 ms | 1 |

The original isolated zone group made 16 OSRM attempts in both normal and shuffled
order (seed 504). The stop warning is independent. Running just
`-t "across the bay for a tricycle when the server does not answer" --silent=false`
with the fetch guard passed with zero fetches and logged `preview_stops_surcharge_failed`
twice, once for each stop. The RPC mock supplies the error text.

## Regression checks

Direct and multi-stop routes default to a local missing-route result. Cases that
need road geometry or duration supply it. An unexpected fetch fails the test even
if the service catches the rejection. Each zone case gets fresh service caches
without advancing the clock. This also prevents a cached empty zone list after
PGRST202 from skipping the rejection, throw and undefined cases on the same trip.
Each checks its own zone read. The three concurrent quotes still share one route
and one zone read.

| Selection | Passed | Wall time including startup |
| --- | ---: | ---: |
| Original filter, three consecutive runs | 56/56 each | 3.61 s, 2.91 s, 3.54 s |
| Original filter, delayed OSRM probe | 56/56 | 3.43 s |
| Original filter, seed 504 | 56/56 | 6.01 s |
| `-t "zone minimum"` | 17/17 | 2.96 s |
| Zone group, seeds 504 and 725 | 17/17 each | 3.65 s, 3.48 s |
| Full file, no filter | 366/366 | 4.58 s |
| Full file, seed 504 | 366/366 | 5.52 s |

Shuffled runs add `--sequence.shuffle.tests --sequence.seed=504` or seed 725.
All runs after the fix had zero fetch attempts and zero blocked connections.
From the repository root, `node node_modules/typescript/bin/tsc --noEmit -p packages/api`
and `git diff --check` both exited successfully.

## Review follow-up (P3)

The fetch guard now compares the attempted hostnames to an empty list. A temporary
override in the home-card case used the actual route lookup with fetch still mocked.
Before the change the failure showed only a count of one. After the change it named
`router.project-osrm.org`. A second probe covered URL and Request objects and a
relative path. It showed both test hostnames and `<unknown host>`, without exposing
the test path or query value. Neither probe reached a socket. Both probes were
removed before the following runs.

| Selection after P3 | Passed |
| --- | ---: |
| Original filter, delayed OSRM, three consecutive runs | 56/56 each |
| Zone group, normal order and seed 1 | 17/17 each |
| Full file, normal order and seed 9001 | 366/366 each |
| Original filter, seed 31337 | 56/56 |

API type checking and whitespace checks passed. The independent review covered
the original patch. The author verified this diagnostic change separately.

In a local integration with TG-503 (`1f2a907ad` on `235bb3d7d`), the original
filter passed 59/59, the zone group 19/19 and the full file 376/376. After
#2191 and #2181 landed, the same test diff applied cleanly to master
`e0dba4fb3` with the delayed OSRM probe and network connections blocked.

| Selection on `e0dba4fb3` with the patch | Passed |
| --- | ---: |
| Original filter, three consecutive runs and seed 31337 | 59/59 each |
| Zone group, normal order and seed 1 | 19/19 each |
| Full file, normal order and seed 9001 | 376/376 each |
| Six files together, including the full ride suite | 473/473 |

The six-file run adds `rideFare`, `vehicleRouteQuote`, `businessQuoteFare`,
`fare-raise` and `create-ride-offline` from the same test directory. The first
attempt in a partial checkout could not load `supabase/tests/00846/fare-cases.json`.
Restoring that fixture from the same revision allowed all six files to run.
No fetch or socket attempt was detected in the completed runs.
