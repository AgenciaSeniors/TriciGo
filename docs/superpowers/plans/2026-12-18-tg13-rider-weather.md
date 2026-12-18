# TG-13 — Weather display during a location change

## Plan

Start at `fa0d993e`. Home can replace a cached position with a GPS fix. It renders the weather chip and its accessible label whenever [useWeather](../../../apps/client/src/hooks/useWeather.ts) supplies data. This is an informational reading independent of fare calculation.

1. Drive the hook with synthetic positions and in-memory responses. Start with a recent cached observation, switch to a distant point and delay or fail the next reading. Test loss of position, late responses and return after the existing thirty-minute cache limit.
2. Check missing and invalid temperatures alongside a real zero and valid decimals. Verify both the returned data and the stored entry.
3. Record reproduced defects, keep corrections local to this hook and retest. Check the rider integration, types, lint, locale parity and local PR gate.

No live networking, maps, account operations, permission changes, pricing, city availability, search or Home edits. The weather hook, city normalization utility, focus helper and tests classify outside the sensitive areas.

## Reproduction

The [probe](../../../apps/client/src/screens/__tests__/riderWeatherLocation.screen.test.tsx) renders the real weather hook in jsdom against in-memory storage and a local response queue. Weather and GPS are simulated. The test supplies no map credentials.

```sh
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 riderWeatherLocation.screen
```

At `5e508681`, nine of eleven checks failed. The hook already handled a valid zero and a negative decimal. All eleven pass after the fix. Adding the Home, theme and return-suggestion checks produced 29 passes in five files.

### TG-269 — A previous city's reading stays visible

1. Seed a recent 27 °C observation for Havana. Move to a distant point and hold the simulated response. The original probe reported `27 La Habana pending`. Expect the earlier reading to disappear while the replacement is pending and if the request fails.
2. Remove the position with a reading on screen. Repeat during an outstanding request and complete it late. Expect neither a reading nor a pending state. The late result must not populate storage.
3. Return while the cache is fresh and check that no network request is needed. Advance the clock to the thirty-minute limit and return again. Expect one lookup and the new temperature. The original hook made no request.

The hook now associates an observation with the location that produced it. It reuses the existing proximity threshold and revalidates storage on focus and foreground.

### TG-270 — Missing temperatures become zero

Supply an absent, blank or nonnumeric value for `temp_C`, then a numeric prefix followed by text. The original hook returned zero or accepted the prefix. Expect no reading or new cache entry. A valid numeric zero and a decimal must remain valid. Seed a null temperature in storage and verify it is replaced with the next valid observation.

## Device retest

On Android and iOS test builds, start with a simulated cached location and move to a distant GPS fix. Repeat offline. Check both the weather chip and its accessible label. Resume after thirty minutes with a controlled valid reading. Repeat with a blank temperature and with zero. Record the device, build, time, screenshot and round ID. Real GPS, network, screen reader output and native rendering remain unverified.
