# TG-33 · Count drivers near the passenger pickup

**Draft for review, point 4.** The Matanzas pilot needs a local count.
Neither the radius nor the treatment of small counts is decided. No
change here enables a province or modifies matching, fares or the app.

## Two independent failures on 5f505512

In `apps/client/app/(tabs)/index.tsx`, IdleView calls
`count_online_drivers({ p_within_minutes: 5 })` on mount and every
30 seconds. Migration 00180 counts online profiles with a heartbeat
strictly newer than the cutoff. It receives no pickup. The chip appears
for any positive response. Each completion can overwrite a newer result.

To reproduce, use the signed-in home setup from
`apps/client/src/screens/__tests__/bookRide.screen.test.tsx` in a disposable
copy. Register the count path after the default fake RPC handler. Assert
the request body above. For each row below, read the visible Spanish chip
after rendering the home screen and draining pending updates. Use 1 km
and 640 km as synthetic distances, 30 and 60 seconds as heartbeat ages.
Use 5 km **only as a test parameter**. Compare returning the count of
fresh online profiles with returning that same count filtered by distance.

| Input | Current contract | Distance-filtered fixture | Desired |
| --- | --- | --- | --- |
| Near only | 1 | 1 | 1 |
| Remote only | 1 | hidden | hidden |
| Both | 2 | 1 | 1 |
| Offline plus online at exactly 300 seconds | hidden | hidden | hidden |
| Empty | hidden | hidden | hidden |
| Success 2, HTTP 400, success 1 | 2 → hidden → 1 | same | same |
| First read held, next returns 0, first returns 2 | 2 | 2 | hidden |
| First read held, next returns 1, first fails with HTTP 400 | hidden | hidden | 1 |

For the final rows hold the first HTTP response in a promise, invoke the
captured 30-second callback, assert its result, then settle the promise
and assert again. Four of eight checks failed on the current contract.
Two still failed with distance filtering. This exercised the real screen
with synthetic HTTP, without executing PostGIS or using a device.

## Proposed sequence

1. Agree on the pickup source, radius and eligibility. Count distinct
   fresh drivers once even when they have multiple vehicles. Decide
   explicitly how a busy driver, a cargo-only vehicle, test accounts,
   sparse areas and missing location affect display. The home count is
   informational and must never guarantee an offer. Do not infer a
   radius from dispatch range or use the length of a map response.
   Migration 00645 caps those pins at 50 and varies their locations.
2. After plan review, add an authenticated, aggregate-only RPC under a
   new name. Preserve the existing signature for installed clients.
   Validate coordinates, bind the distance limit on the server, use the
   indexed geography predicate and server clock, and return no individual
   rows. Review repeated-query privacy, minimum cohort and rate limits
   before exposing the result. Explicit grants, a fixed search path and
   test-account isolation need dedicated SQL tests. Inspect the query
   plan on representative synthetic data before enabling polling.
3. In IdleView key reads by current pickup and session. Clear the old
   chip immediately on a change or invalid pickup. Apply success **and**
   failure only from the latest read for the same key while mounted.
   Invalidate pending reads on blur, sign-out and unmount. Refresh once
   on return. Hide on missing RPC, permission denial, failure or zero.
   A national fallback would reintroduce the first failure. Confirm
   that failure telemetry can distinguish a failed read from a real zero
   without logging coordinates.
4. Run the matrix against the implementation. Add location switches
   during a read, late success after logout, both sides of the radius
   and a driver across a provincial boundary but within range. Verify
   the actual badge on Android and iOS in all three locales. Test old
   clients with the new server and a new client without the RPC.
   Roll back by disabling the new display, retaining both contracts.

Independent plan review precedes implementation. Check access, schema,
dispatch and the money-sensitive home route again on the real diff.
Coordinate with pending home changes before modifying IdleView.

## Verification commands for the reviewer

Use an isolated checkout of this branch with dependencies installed.
Run the control from the repository root first. Keep the existing test
files unchanged. The temporary sibling below reuses only the imports,
fixtures and signed-in fake HTTP setup before the first search helper.

```sh
cd apps/client
dir=src/screens/__tests__
vitest=../../node_modules/.bin/vitest
"$vitest" run --maxWorkers=1 bookRide.screen qaRound2Copy
```

In the same shell, create a diagnostic file only in the disposable copy.
The first run should fail four cases, the second only the two late
responses. The distance filter runs on the synthetic rows in the fake
handler. It does not patch the screen or call the database.

```sh
probe="$dir/tg33CountProbe.screen.test.tsx"
test ! -e "$probe" || exit 1
sed '/^async function openDestinationSearch(/,$d' "$dir/bookRide.screen.test.tsx" > "$probe"
cat >> "$probe" <<'PROBE'
const countPath = '/rest/v1/rpc/count_online_drivers';
const badge = () => screenText().match(/\d+ conductor(?:es)? activo(?:s)?/)?.[0] ?? '';
async function mountCount() {
  const every = vi.spyOn(globalThis, 'setInterval');
  try {
    await renderScreen(HomeScreen);
    await waitFor(() => getByText('¿A dónde vamos hoy?'));
    await flush();
    const ticks = every.mock.calls.filter(([, ms]) => ms === 30_000);
    return async () => {
      await act(async () => {
        for (const [tick] of ticks) if (typeof tick === 'function') tick();
      });
      await flush();
    };
  } finally { every.mockRestore(); }
}

describe('TG-33 driver count', { timeout: 30_000 }, () => {
  const near = { km: 1, fresh: true, online: true };
  const far = { ...near, km: 640 };
  it.each([
    ['local', [near], '1 conductor activo'],
    ['remote', [far], ''],
    ['both', [near, far], '1 conductor activo'],
    ['offline or at cutoff', [{ ...near, online: false }, { ...near, fresh: false }], ''],
    ['empty', [], ''],
  ] as const)('%s', async (_, rows, expected) => {
    const available = rows.filter(r => r.fresh && r.online);
    const scoped = process.env.COUNT_MODE === 'local';
    backend.onPath(countPath, () => json(available.filter(r => !scoped || r.km <= 5).length));
    await mountCount();
    expect(backend.requests.filter(r => r.path.startsWith(countPath)).map(r => r.body))
      .toEqual([{ p_within_minutes: 5 }]);
    expect(badge()).toBe(expected);
  });

  const failure = () => json({ message: 'synthetic' }, { status: 400 });
  it('recovers after failure', async () => {
    const replies = [json(2), failure(), json(1)];
    backend.onPath(countPath, () => replies.shift()!);
    const refresh = await mountCount();
    expect(badge()).toBe('2 conductores activos');
    await refresh();
    expect(badge()).toBe('');
    await refresh();
    expect(badge()).toBe('1 conductor activo');
  });

  it.each([false, true])('ignores an older response, failed=%s', async failed => {
    let settle!: (response: Response) => void;
    const held = new Promise<Response>(resolve => { settle = resolve; });
    let reads = 0;
    backend.onPath(countPath, () => ++reads === 1 ? held : json(failed ? 1 : 0));
    const refresh = await mountCount();
    await refresh();
    expect(reads).toBe(2);
    const expected = failed ? '1 conductor activo' : '';
    expect(badge()).toBe(expected);
    await act(async () => { settle(failed ? failure() : json(2)); });
    await flush();
    expect(badge()).toBe(expected);
  });
});
PROBE
COUNT_MODE=global "$vitest" run --maxWorkers=1 tg33CountProbe.screen
COUNT_MODE=local "$vitest" run --maxWorkers=1 tg33CountProbe.screen
```

After review, discard the diagnostic copy. When the RPC changes, update
the request assertion to check the new pickup contract before turning
these cases into permanent tests.
