# TG-8 · Recover a driver map download after losing the connection

[Decision D22](https://edua56621636.atlassian.net/browse/TG-8?focusedCommentId=13325)
requires one active style on the device. The [rider plan](https://github.com/AgenciaSeniors/TriciGo/pull/1930)
is separate. This document isolates connectivity and lifecycle failures
in the driver app on master `757db753`. It does not authorize a change of
style, tile provider or tile budget.

## Reproduction and scope

[The layout](../../../apps/driver/app/_layout.tsx) mounts
[useDynamicOfflineMap](../../../apps/driver/src/hooks/useDynamicOfflineMap.ts)
once. Its 30 second poll reads the location store. It checks connectivity
and cancellation before calling [nearbyService](../../../packages/api/src/services/nearby.service.ts).
The response can arrive after either condition changes. The hook stores the
position before the pack is ready. A failed creation therefore leaves a
stationary driver behind the movement check. A rejected lookup behaves
differently because the location is still eligible for a retry.

A test double for the native manager records requested operations. It models
an accepted creation as available immediately. The tests cannot show whether
a native download finished, how many tiles made it to disk or whether streets
were visible. The fixture uses the current navigation style and a synthetic
location to isolate the failure from any theme migration.

| Case | Observed at baseline | Required |
| --- | --- | --- |
| Same position after success | One creation | Keep |
| Offline startup, then reconnect | No initial call, one pack on recovery | Keep |
| Existing matching pack | Reused | Keep |
| Rejected region lookup | Retry succeeds | Keep |
| Lose network while looking up the cell | Starts a download offline | Defer until connected |
| Root unmounts before lookup returns | Starts a new download | Discard the stale response |
| Creation rejects at a fixed location | No pack after two more polls | Allow one bounded retry |
| Legacy pack, connection lost during lookup, replacement fails | Old pack deleted | Do not begin replacement after losing the connection |

## Proposed change after independent review

1. Add tests under `apps/driver/src/hooks/__tests__` before modifying
   the hook. Retain the four passing controls. Include a late result after
   crossing a cell, two polls during one lookup, a successful empty RPC
   result, and account or theme changes while the request is pending.
2. Keep network lookup, valid empty result and usable coverage separate.
   A successful empty region should still suppress redundant polls at the
   same point. A failed download must allow a bounded retry at the same
   point. Avoid a fast loop or overlapping downloads. Recheck lifetime,
   intended region, style and connectivity after awaited reads and before
   every destructive manager call. Ignore stale callbacks after unmount.
3. Verify the native SDK's error and completion events on both platforms.
   Treat the create call as initiation. Preserve usable coverage until the
   replacement completes, including process death and disk exhaustion.
   Before staging a replacement, check tile capacity for both versions.
   If staging is unsafe, keep the usable pack and defer. Do not count the
   same completed version twice. A failed deletion cannot free budget.
   Refresh metadata only after the corresponding operation is confirmed.
4. Reuse the [existing region rules](../../../packages/utils/src/offlineRegion.ts).
   Keep the current RPC and the zero-coordinate-logging requirement for
   new diagnostics. Do not alter dispatch, trip state or the location stream.
   Coordinate any future style changes with both live trip and idle maps.
5. Rehearse on Android and iOS in controlled conditions. Interrupt download,
   restart on the same cell, recover without moving, switch theme during
   download and verify streets offline outside the ambient cache. Record
   aggregate bytes and tile counts only. Check that a full device remains
   usable. Keep native or dependency changes out of this scope.

## Verification commands for the reviewer

Run from the repository root. The first command is the existing green
control. The second extracts only the synthetic test below. Expect four
passes and four failures on the baseline. Retry after any future fix.
The temporary test is removed on exit.

```sh
(cd packages/utils && ../../node_modules/.bin/vitest run offlineRegion mapStyles --maxWorkers=1)
(
  set -eu
  plan=docs/superpowers/plans/2026-12-21-tg8-driver-pack-retry.md
  dir=$(mktemp -d apps/driver/src/hooks/__tests__/tg8Driver.XXXXXX)
  testfile="$dir/driverPack.screen.test.tsx"
  trap 'rm -f "$testfile"; rmdir "$dir"' EXIT
  awk '/^```tsx$/{p=1;next} /^```$/{p=0} p' "$plan" > "$testfile"
  (cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 "${testfile#apps/driver/}")
)
```

```tsx
import { act } from 'react';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_STYLE_LIGHT as light, MAP_STYLE_NAV_NIGHT as night } from '@tricigo/utils';
import { useLocationStore } from '@/stores/location.store';

vi.mock('react-native', async original => ({
  ...await original<typeof import('react-native')>(),
  Platform: { OS: 'android' },
}));

const region = {
  cellKey: 'test-cell', ne: [-82.32, 23.16], sw: [-82.40, 23.08],
};
const lookup = vi.fn(async () => region);
let online = true;
vi.mock('@tricigo/api', () => ({
  nearbyService: { getOfflineRegionForPoint: lookup },
  getOnlineStatus: () => online,
}));

const key = '@tricigo/offline-pack-meta';
type Pack = { name: string; styleURL: string };
const packs = new Map<string, Pack>();
const manager = {
  getPack: vi.fn(async (name: string) => packs.get(name) ?? null),
  deletePack: vi.fn(async (name: string) => packs.delete(name)),
  createPack: vi.fn(async (pack: Pack) => { packs.set(pack.name, pack); }),
};
const local = createRequire(import.meta.url);
const id = local.resolve('@rnmapbox/maps');
const previous = local.cache[id];
let useDynamicOfflineMap: () => void;
beforeAll(async () => {
  // The hook loads Mapbox with a native require.
  local.cache[id] = { loaded: true, exports: { default: { offlineManager: manager } } } as NodeModule;
  ({ useDynamicOfflineMap } = await import('@/hooks/useDynamicOfflineMap'));
});
afterAll(() => {
  if (previous) local.cache[id] = previous;
  else delete local.cache[id];
});
beforeEach(async () => {
  vi.useFakeTimers();
  online = true;
  packs.clear();
  vi.resetAllMocks();
  await AsyncStorage.removeItem(key);
  useLocationStore.getState().setLocation(23.13, -82.36, null);
});

function Root() {
  useDynamicOfflineMap();
  return null;
}
const poll = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
};
const pack = () => packs.get(region.cellKey)?.styleURL;
function deferLookup() {
  let resolve!: (point: typeof region) => void;
  lookup.mockImplementationOnce(() => new Promise(r => { resolve = r; }));
  return () => act(async () => { resolve(region); });
}

it('avoids duplicate downloads on a stationary successful lookup', async () => {
  await renderScreen(Root);
  await poll();
  expect(pack()).toBe(night);
  expect(manager.createPack).toHaveBeenCalledTimes(1);
});
it('waits for a connection on a cold start', async () => {
  online = false;
  await renderScreen(Root);
  await poll();
  expect(lookup).not.toHaveBeenCalled();
  online = true;
  await poll();
  expect(pack()).toBe(night);
});
it('reuses a matching pack after restart', async () => {
  packs.set(region.cellKey, { name: region.cellKey, styleURL: night });
  await AsyncStorage.setItem(key, JSON.stringify({ [region.cellKey]: { styleURL: night, tiles: 800, lastUsedAt: 0 } }));
  await renderScreen(Root);
  expect(manager.deletePack).not.toHaveBeenCalled();
  expect(manager.createPack).not.toHaveBeenCalled();
});
it('retries a rejected region lookup at the next poll', async () => {
  lookup.mockRejectedValueOnce(new Error('offline'));
  await renderScreen(Root);
  expect(pack()).toBeUndefined();
  await poll();
  expect(pack()).toBe(night);
});
it('defers a late result received offline and resumes when stationary', async () => {
  const finish = deferLookup();
  await renderScreen(Root);
  online = false;
  await finish();
  expect.soft(manager.createPack).not.toHaveBeenCalled();
  online = true;
  await poll();
  expect(pack()).toBe(night);
});
it('does not start new downloads after unmount', async () => {
  const finish = deferLookup();
  const screen = await renderScreen(Root);
  await screen.unmount();
  await finish();
  expect(manager.createPack).not.toHaveBeenCalled();
});
it('recovers after pack creation fails without movement', async () => {
  manager.createPack.mockRejectedValueOnce(new Error('offline'));
  await renderScreen(Root);
  expect(pack()).toBeUndefined();
  await poll();
  await poll();
  expect(pack()).toBe(night);
});
it('does not erase an existing pack after losing network during lookup', async () => {
  const finish = deferLookup();
  packs.set(region.cellKey, { name: region.cellKey, styleURL: light });
  manager.createPack.mockRejectedValueOnce(new Error('offline'));
  await renderScreen(Root);
  online = false;
  await finish();
  expect.soft(manager.deletePack).not.toHaveBeenCalled();
  expect(pack()).toBe(light);
});
```

## Plan review

Pending independent review. The driver hook calls nearbyService, which
puts the implementation in dispatch. Recheck the actual paths before
coding. Review the additional access and money checklists if changing the
layout or home route. No runner was available here and no verdict was issued.
