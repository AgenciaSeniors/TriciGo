# TG-33 rehearsal and handoff

00870 adds service areas, per-area current weather and forecasts, and a public driver band. The old Havana weather RPC, Havana forecast table, fare validator, completion function and global driver counter are unchanged. The legacy counter still returns an exact global count to installed apps; retiring it is a separate release decision.

00867 and 00868 are already applied in production. Apply 00870, deploy `sync-weather`, `sync-weather-forecast` and `track-competitor-prices`, then publish the web/admin/apps. No base tariff or dispatch behavior changes here.

## Rain that was already in the quote

00867 keeps for an hour the multipliers Havana served, so a forecast that changes between the quote and the booking does not charge the rain twice. `weather_area_forecast_history` does the same for every other area, with the same rules (likely rain only, the 12 hour deadline, the switch, one hour of life and a job that prunes it every minute). The booking asks `_weather_forecast_served_at` with the pickup, so what Havana served is not a credential in Matanzas, and the other way round. It reads the history and the slots, each slot until its own 12 hours: a forecast that runs out with no new one is put in the history by nobody. Cases H1 to H17 of `tests.sql`.

A page or an app from before 00870 asks for the forecast without a place, and that is Havana's for any pickup. Two things keep the rain from being charged twice there:

- **Quotes already on a screen.** Until the migration every place was served Havana's forecast, so 00870 puts what it served in the history, once and for its hour, under `*`: it counts wherever the pickup is, outside every area too (L1, L2, L5, L6).
- **Quotes after it.** Clients can no longer call that reader (L3). An older client gets no forecast and quotes the plain price; the rain of the hour of the ride is charged then, once, with its notice and free cancellation (L4).

An app from before 00867 does not ask for the forecast at all: it quotes with the weather of that moment, and `get_weather_surge()` is Havana's for any pickup. 00867 keeps what it served for an hour and the booking accepts it in every place (L7).

So an older client loses the forecast, in Havana too, until it is updated. #2178 was published first, so its page is one of those clients: apply 00870 right before this is published, and that time is short.

## Isolated SQL rehearsal

Use a disposable local Postgres 17 cluster with PostGIS, the same permissions as the template, and `PGBIN`, `PGHOST`, `PGPORT`, `PGUSER` pointing only to that cluster.

```bash
bash supabase/tests/00870/run.sh none
# Expected: exit 1 and a FAIL line.
bash supabase/tests/00870/run.sh supabase/migrations/00870_area_weather_and_driver_bands.sql
# Expected: PASS. Applies twice, rejects altered guarded bodies, then starts fresh and applies a CRLF copy twice.
```

The scaffold reuses 00868's real scheduled price, snapshot and completion contracts. The business issuer and price bodies come byte-for-byte from 00846; only its unchanged membership gate is a boundary stub. `legacy-counter.sql` is copied from 00180 to assert it stays unchanged. The driver table has its own-row RLS boundary. `tests.sql` exercises coverage, overlap, weather isolation, manual rain and audit, forecast compatibility and staleness, business pickup pricing, scheduled price and completion parity, bands at 4/5/9/10/25, test accounts, heartbeat and spatial edges, configurable thresholds and denied client access.

Rebuild the input fixtures and patches without a database, from the repository root:

```bash
node supabase/tests/00870/build-fixtures.mjs
```

Every JavaScript replacement which could contain SQL dollar quotes uses a callback. The migration patches the live body only behind an exact normalized md5 fence. Unknown definitions abort the migration. The issuer baseline (b4517fda223850d03160e34d0855fb77) is derived from the unchanged 00846 definition. Read in production on 2026-12-28 (read only): `_business_quote_fare`, `issue_business_quote` and `get_weather_surge` have the bodies this migration expects. Check them again right before applying. The business helper's old signature is dropped in the same transaction as the new caller and grants.

## Expected body hashes

| Function | Before | After |
| --- | --- | --- |
| `_business_quote_fare` (new signature includes pickup before `p_at`) | `6cc37c7564022a01db0a30bd9145d336` | `f19ef60a1d0bcf134a9ea5af00868114` |
| `issue_business_quote` | `b4517fda223850d03160e34d0855fb77` | `06e9b4846c9f3dc277e309f1f0d152a0` |
| `_reprice_scheduled_ride` | `94ddf5af83434b0bfb9c5621729b428f` | `fd24a752f7274345ea8c2d26cbe1d846` |
| `tg_rides_scheduled_quote` | `d469928b47a3f152d7e1b199fb623530` | `d239bc542365e31a0791cd32785e74b9` |

`get_weather_surge()` stays `f34b488d5a039c39c77c12aaefb212ed`. No new body is generated for `complete_ride_and_pay` or `tg_rides_validate_estimated_fare`: the former honors the estimate snapshot or the ride's declared multiplier first; the latter mentions weather only in a comment.

## Targeted application tests

From `packages/api`:

```bash
node ../../node_modules/vitest/vitest.mjs run ../../supabase/functions/sync-weather/index.test.ts ../../supabase/functions/sync-weather-forecast/index.test.ts ../../supabase/functions/track-competitor-prices/index.test.ts src/services/__tests__/areaWeatherFare.test.ts src/services/__tests__/ride.test.ts
```

From `apps/client`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/areaDriverBand.screen.test.tsx
```

From `apps/admin`:

```bash
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/weatherRain.screen.test.tsx
```

From the repository root:

```bash
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/client
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node node_modules/typescript/bin/tsc --noEmit -p packages/i18n
git diff --check
```

## Sandbox limits on 2026-12-26

- Fetch could not write the common Git directory: `cannot open 'C:/TG/repo/.git/worktrees/tg33area/FETCH_HEAD': Permission denied`. HEAD and the local remote-tracking reference both held `6dac64a2d5014879b70d559c5f899f97c15953ca`, including the approved plan. No hard reset was performed after the failed fetch.
- Vitest failed before collecting tests: `[plugin externalize-deps] Error: spawn EPERM`. It was not retried. Behavioral tests and the red/green proof remain to run outside this sandbox.
- Bash also refused even a syntax check: `bash.exe: fatal error - CreateFileMapping ... Win32 error 5`. It was not retried.
- `psql` is absent from PATH. No SQL rehearsal or service call was attempted.
- No commit, push, deployment, production access or dependency installation was performed.

## Executed checks

- All four package type commands above exited 0. TypeScript prints no success line.
- `node supabase/tests/00870/build-fixtures.mjs` printed the four before/after pairs above and exited 0.
- TypeScript `transpileModule` reported `PASS: syntax of 7 changed Edge Function files`. This is syntax validation, not a Deno semantic check or a behavioral test.
- After changing the writers to process areas concurrently within the cron deadline, syntax validation also reported `PASS: syntax of both concurrent weather writers`.
- The three locale JSON pairs parsed and reported `PASS: area-weather and driver-band text exists in es/en/pt`.
- `git diff --check` exited 0.

## Changed files

- `supabase/migrations/00870_area_weather_and_driver_bands.sql`: private area/weather tables, compatibility RPCs, driver bands, and guarded price patches.
- `supabase/tests/00870/scaffold.sql`: real TG-90 price contracts plus business issuer and driver access fixtures.
- `supabase/tests/00870/tests.sql`: behavioral weather, forecast, price, band and access checks.
- `supabase/tests/00870/run.sh`: red/green, double apply, altered-body guards and a fresh CRLF run.
- `supabase/tests/00870/build-fixtures.mjs`: deterministic extraction and patch generation with literal dollar quotes.
- `supabase/tests/00870/live-bodies.sql`: unmodified 00846 and 00775 input definitions.
- `supabase/tests/00870/legacy-counter.sql`: the unchanged installed-app counter fixture.
- `supabase/tests/00870/hashes.json`: expected input and output hashes.
- `supabase/tests/00870/README.md`: commands, limits, deploy order and handoff.
- `supabase/functions/_shared/service-areas.ts`: service-owned canonical sample reader.
- `supabase/functions/sync-weather/index.ts`: independent area readings, local fallback and Havana compatibility writes.
- `supabase/functions/sync-weather/index.test.ts`: weather and write isolation between the two areas.
- `supabase/functions/sync-weather-forecast/index.ts`: separate forecast aggregation, storage and pruning per area.
- `supabase/functions/sync-weather-forecast/index.test.ts`: isolated rain, probability and failure cases.
- `supabase/functions/track-competitor-prices/index.ts`: weather at each route's pickup.
- `supabase/functions/track-competitor-prices/index.test.ts`: Havana/Santiago comparison and read failure.
- `packages/api/src/services/ride.service.ts`: exact pickup request keys, point-aware weather and PGRST202 fallbacks.
- `packages/api/src/services/admin.service.ts`: area status reader and area-aware manual button.
- `packages/api/src/services/__tests__/areaWeatherFare.test.ts`: real HTTP serialization, boundary keys and compatibility cases.
- `packages/api/src/services/__tests__/ride.test.ts`: existing weather mocks and forecast assertions follow the new arguments.
- `packages/api/vitest.config.ts`: include the observatory handler's new test file.
- `apps/client/src/hooks/useAreaDriverBand.ts`: polling/focus refresh, pickup invalidation and ordering guards.
- `apps/client/app/(tabs)/index.tsx`: replace the global home counter with the pickup band.
- `apps/client/src/screens/__tests__/areaDriverBand.screen.test.tsx`: real home ordering, pickup change and network-error regressions.
- `apps/admin/src/app/settings/weather/page.tsx`: show both areas and scope manual declarations to the selection.
- `apps/admin/src/app/settings/platform-config/page.tsx`: labelled/helped numeric driver thresholds.
- `apps/admin/src/screens/__tests__/weatherRain.screen.test.tsx`: area selection and threshold editing in the real panel.
- `packages/i18n/src/locales/es/admin.json`: area weather and driver-band configuration text.
- `packages/i18n/src/locales/en/admin.json`: corresponding English text.
- `packages/i18n/src/locales/pt/admin.json`: corresponding Portuguese text.
- `packages/i18n/src/locales/es/rider.json`: “o más” band wording.
- `packages/i18n/src/locales/en/rider.json`: “or more” band wording.
- `packages/i18n/src/locales/pt/rider.json`: “ou mais” band wording.
- `CLAUDE.md`: short maintained TG-33 rule and deploy note.
