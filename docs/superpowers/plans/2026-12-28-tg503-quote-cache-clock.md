# TG-503 | Refresh quote reads after a device clock rollback

## Evidence and scope

On master `5cc67c04d`, `dedupe` accepts a negative age. The cleanup above 50 keys
also retains future entries and entries aged exactly 20 seconds. The [original
probe](https://github.com/AgenciaSeniors/TriciGo/blob/9ea9c3e0c4075329d3a3257f1125a3baba2153ec/docs/superpowers/plans/2026-12-28-tg90-quote-cache-clock.md)
in #2187 returned [9000, 2] instead of [3000, 3] after a 1 ms rollback, per
[TG-503](https://edua56621636.atlassian.net/browse/TG-503). The pair measures
preview units and weather reads. No incorrect charge was established.

Limit the patch to `packages/api/src/services/ride.service.ts` (the private quote
cache) and `packages/api/src/services/__tests__/ride.test.ts`. Keep this plan
separate from #2187. All four open branches inspected still use the same faulty
age comparisons. Leave those branches and their migrations untouched.

| Revision | Key contract to retain |
| --- | --- |
| master, #2154 97262d927, #2161 625d9c897 | Global immediate weather. Routes include waypoints and zones use endpoint pairs. |
| #2178 5e4cb417b | Also separate forecasts by three-hour UTC slot. |
| #2179 3b5d9fb3f | Also separate weather by pickup and preserve the geographic RPC arguments and existing fallback. |

## Decision

1. Sample Date.now() once on entry to each dedupe call. Reuse the stored promise
   only if age = now minus entry.at is finite, at least zero and strictly below
   20,000 ms. Timestamp the replacement with that same sample before waiting for
   any result. Keep sharing pending and settled reads. Use the same predicate
   for opportunistic pruning when size exceeds 50, including future entries.
2. Replace only a missed key on the ordinary path. Never flush all valid keys.
   Preserve dedupeRead's promise identity check so a late null cannot evict
   a newer read. Keep the same error handling, timeouts, fallback amounts and
   request keys. An old caller still receives its own result. Do not add exports.
3. A rollback can trigger one extra read per affected key, including route, FX,
   wait cap and zone. A clock change that leaves the sampled age within the
   window remains eligible. This is a wall-clock age policy, with no claim to
   measure real elapsed time during unobserved clock changes.
4. No new sharing of rider data or caching of pricing experiments. No changes
   to permissions, service selection, scheduling, booking, dispatch, server
   validation, payment, UI or RPCs. Changing a device clock must confer no new
   authority to set a fare. Roll back the helper and regression tests together
   through review if quote requests multiply unexpectedly.

## Verification commands for the reviewer

Run these read-only checks on the base before implementation. Confirm the TTL,
two different comparisons, all callers, the identity guard and test fixtures.

```sh
git grep -n -E 'DEDUPE_TTL_MS|_dedupeCache|dedupe(Read)?[(<]|const (routeKey|surgeKey|zoneKey)' -- packages/api/src/services/ride.service.ts
git grep -n -E 'TRICICLO_CONFIG|resetModules|TG-167 optional quote FX' -- packages/api/src/services/__tests__/ride.test.ts
git grep -n 'getLocalFareEstimate' -- apps/client/src/hooks/useRide.ts apps/web/src/app/book/page.tsx apps/admin/src/components/support/AssistServiceChange.tsx
```

## Regression coverage

Keep one module instance per scenario. Use simulated time, route, FX and RPCs.
Reset the module between scenarios and restore the clock and mocks on failure.

* Reproduce the original probe through getLocalFareEstimate. Two simultaneous
  calls at t share [3000, 1]. With rain at t+19,999 still get [3000, 1]. At
  t+20,000 get [9000, 2]. Clear the rain and move back 1 ms. Two simultaneous
  requests both return 3000 with only three reads in total. Return to t+20,000
  and reuse the replacement. Check expiry again relative to its insertion.
* Quote pickup A at t and B at t+10 ms. At t+9 ms, requesting A and B again
  should leave A at one route read and B at two. Count route calls by coordinates,
  since master shares a single immediate weather key across both pickups.
* For each row below, use a fresh module and quote A at t. At sweep time,
  quote 51 other nearby pickups with distinct six-decimal keys. Return an
  empty array for each zone RPC. Repeat the last pickup at sweep time and
  require one route read for it. Then query A at probe time. In both rows A
  would look fresh if pruning failed, making the check independent of lookup.

  | A during sweep | Sweep time | Probe time | Total A route reads |
  | --- | --- | --- | --- |
  | Future | t minus 1 ms | t | 2 |
  | Exactly expired | t plus 20,000 ms | t plus 19,999 ms | 2 |

* Hold the first zone RPC pending. After rollback start a second quote. Check
  the second RPC started before awaiting its quote, so a failure to replace
  the first read fails directly. Return the new zone minimum, then resolve
  the first with null data. A third quote must still see the replacement
  with two zone reads in total. Also
  check a late success cannot overwrite the replacement. Keep the existing
  optional FX retry and failure tests green.
* Run the targeted tests on the untouched base first and on the fix second.
  Then run the full file and type check. In disposable integration copies only,
  repeat for #2178 and #2179 with different slots and verify #2179 sends the
  original p_lat and p_lng on retry. Include areaWeatherFare there when present.

```sh
printf '%s\0' packages/api/src/services/ride.service.ts packages/api/src/services/__tests__/ride.test.ts | node scripts/review-areas.mjs --stdin
cd packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts -t TG-503 --maxWorkers=1 --no-cache
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts areaWeatherFare --maxWorkers=1 --no-cache
node ../../node_modules/typescript/bin/tsc --noEmit
```

Before closure, repeat the repository checks, review the final commit range
and exercise rider, web booking and support quotes with synthetic data. On an
isolated device, disable automatic time, change simulated weather, correct
the clock backwards during one session and request the same route twice.
Verify the new estimate, a single replacement read and no ride creation.
Restore automatic time. No live traffic or real payments.

## Plan review

Work id `tg-503-quote-clock-plan`. The local path classifier confirmed access,
dispatch and money. Its default comparison uses committed files only, so the
command above passes both planned paths explicitly. The three git grep checks
confirmed the base helper, test fixtures and call sites. These are author checks.

Claude Code reviewed the plan against master `5cc67c04d` on 2026-12-28.
Round 1 returned `APROVADO_COM_RESSALVAS` with no blockers. Two earlier
authentication failures produced no verdict.

* R1. The pruning tests use a new module, a controlled Date and 51 distinct
  additional pickups. Both future and exactly expired routes must be read
  again when the clock would otherwise make them look fresh. The first
  additional route must still hit. Both tests failed on the base.
* R2. Both late zone replies (null and a different floor) leave the new
  floor of 7000 in place with two RPCs. In a disposable copy without the
  promise identity guard the null case returned 3000 instead of 7000.

## Local evidence on 2026-12-28

Node 24.12.0, Vitest 4.1.0, Windows. All requests used simulated dependencies.
The fix uses a single clock sample and the same eligibility check for reuse
and cleanup. The tests sit before TG-167 to keep the end of the file free
for the forecast suites. The local money review identified a route mock
that needed restoring. The final tests restore it during cleanup.

| Check | Result |
| --- | --- |
| Unmodified master | 366 existing ride tests passed |
| Six new tests on the original service | All six failed, including [9000, 2] instead of [3000, 3] |
| Corrected service | 372 ride tests passed, API TypeScript check passed |
| Rider booking and fare breakdown | 58 passed in 2 files |
| Web booking, scheduling and fare breakdown | 41 passed in 3 files |
| Support vehicle change | 7 passed in 1 file |
| Disposable copy of #2178 at 5e4cb417b with patch | 382 passed in ride.test.ts |
| Disposable copy of #2179 at 3b5d9fb3f with patch | 391 passed across ride.test.ts and areaWeatherFare.test.ts |

Two extra probes passed on the patched #2179 copy. After rolling back one
hour, simultaneous support quotes for two riders preserved their respective
variants (3000/3600 became 6000/7200) with the same original pickup on both
weather reads. Two forecast slots each refreshed just once per slot after a
1 ms rollback. The original branches and migrations were untouched.

The screen suites ran in jsdom. Device verification, full release checks
and cross-review of the final commit range remain open. The verdict above
covers only the plan.
