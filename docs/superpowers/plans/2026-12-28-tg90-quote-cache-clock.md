# TG-90 — Bound the lifetime of quote reads after a clock correction

Pending independent plan review for money, access and dispatch. Only the reproduction below
has been run. There is no change to quoting, billing or scheduling in this document.

## Reproduction and impact

On master 5cc67c04d, simultaneous quotes share one weather read. At exactly 20 seconds
a new read observes rain. Moving the device clock back one millisecond immediately after
that read gives the new entry a negative age. The next quote reuses the rain multiplier.
A large backward correction can keep it eligible for the duration of the correction plus
the normal TTL. The same failure occurs on #2178 at 4b076a756 and #2179 at ffb9b0ffd
combined with this master, including after isolating the forecast tests.

These are synthetic preview amounts in the service's integer units. There is no evidence
here of a charge or a change to the server's final fare. The separate forecast test
isolation issue on the two PRs can mask this defect when each case imports a fresh module.
This reproduction uses one module and switches the weather during a single session.

## Proposed scope

1. Check the current stack and coordinate with the owners of #2178 and #2179. Keep their
   weather keys and RPC contracts. Check #2154 and #2161 for concurrent quote edits.
2. In packages/api/src/services/ride.service.ts make cache hits conditional on a finite
   age in [0, 20000) milliseconds. Use the same eligibility rule during opportunistic
   cleanup. Sample the clock consistently. Never retain a future timestamp as a hit.
   Preserve the promise identity check in dedupeRead when an old read finishes late.
3. Limit changes to this helper and regression tests in ride.test.ts. Preserve route,
   pickup, schedule and rider separation, FX and zone semantics, and the existing
   fallback when a read fails. Leave server time, RPCs, permissions, dispatch, prices,
   payment and all UI untouched. No migrations, rollout or flag changes.
4. Add the reproduction as a permanent test after plan review. Exercise forward expiry,
   zero age, a backward jump and recovery, simultaneous quotes, distinct slots and
   pickups, more than 50 entries and a late null result after replacement. On #2179
   also check that the next lookup uses the same pickup coordinates. A clock correction
   may cause one extra request per key. Concurrent callers must share the replacement.

## Run the failing case

From a clean disposable checkout with dependencies installed, use Bash and Node 24.
This runs a temporary sibling of the existing test against the actual service with
mocked routing and RPCs. It does not change the tracked suite. The last assertion on
the affected revisions receives [9000, 2] and expects [3000, 3] (estimate, read count).
The previous assertions must pass. Review and rerun against any newer revision.

```bash
(
  set -eu
  cd packages/api
  probe=$(mktemp -d ./src/services/__tests__/clock-XXXXXX)
  file="$probe.test.ts"
  trap 'rm -f "$file"; rmdir "$probe"' EXIT
  cp src/services/__tests__/ride.test.ts "$file"
  cat >> "$file" <<'TS'

it('TG-90 refreshes an immediate quote after the device clock moves back', async () => {
  vi.resetModules();
  const { rideService: quotes } = await import('../ride.service');
  const start = Date.UTC(2026, 11, 28, 14);
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  try {
    const chain = createMockQueryChain({ data: [], error: null });
    chain.single.mockResolvedValue({ data: {
      ...TRICICLO_CONFIG, base_fare_cup: 0, per_km_rate_cup: 0, per_minute_rate_cup: 0,
    }, error: null });
    chain.maybeSingle.mockResolvedValue({ data: null, error: null });
    mockFrom.mockImplementation(() => chain);
    mockFetchRoute.mockResolvedValue({ distance_m: 4000, duration_s: 300, geometry: [] });
    let multiplier = 1;
    let reads = 0;
    mockRpc.mockImplementation(async (name: string) => {
      if (name === 'get_weather_surge' || name === 'get_weather_surge_at') {
        reads++;
        return { data: multiplier, error: null };
      }
      return { data: null, error: null };
    });
    const quote = async () => (await quotes.getLocalFareEstimate({
      service_type: 'triciclo_basico', pickup_lat: 23.1352, pickup_lng: -82.3599,
      dropoff_lat: 23.1375, dropoff_lng: -82.3964,
    })).estimated_fare_cup;
    expect([await Promise.all([quote(), quote()]), reads]).toEqual([[3000, 3000], 1]);
    multiplier = 3;
    vi.setSystemTime(start + 19_999);
    expect([await quote(), reads]).toEqual([3000, 1]);
    vi.setSystemTime(start + 20_000);
    expect([await quote(), reads]).toEqual([9000, 2]);
    multiplier = 1;
    vi.setSystemTime(start + 19_999);
    expect([await quote(), reads]).toEqual([3000, 3]);
  } finally {
    vi.useRealTimers();
  }
});
TS
  node ../../node_modules/vitest/vitest.mjs run "$file" -t 'TG-90 refreshes' --maxWorkers=1 --no-cache
)
```

## Acceptance and release

After approval, verify the red case on the integration base and green on the fix.
Run the complete file and the area weather suite when present. Test on an isolated
device with synthetic account data and controlled time before release. Recheck
the public rider, support and web booking paths. Request code review on the final
commit range. A green test alone does not approve this plan or any implementation.

```bash
node scripts/review-areas.mjs --base origin/master
cd packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/ride.test.ts areaWeatherFare --maxWorkers=1
../../node_modules/.bin/tsc --noEmit
```

If a regression appears, revert the helper and test change together through review.
Retain the separate test isolation fix and the original server-side fare checks.
