# TG-8 · D22 · Rider offline map when the phone theme changes

## Scope and review boundary

Eduardo chose the active theme only in [D22](https://edua56621636.atlassian.net/browse/TG-8?focusedCommentId=13325).
This supplements [delivery 6 of #1568](https://github.com/AgenciaSeniors/TriciGo/pull/1568)
with a stationary rider and a change during an outstanding lookup. It leaves the
design, Studio rollout, attribution, driver app and provider choices untouched.

Run the existing hook in a synthetic session. First check that a light pack
is created or reused. Test dark startup, theme changes with identical GPS,
loss of connectivity, recovery and a delayed region response. Compare requested
styles and saved metadata with the scheme the rider map uses. Keep this
diagnostic outside the default suite until the fix can pass the active-theme
contract. The hook calls `nearbyService` and falls under dispatch. Its
implementation requires independent plan review. The review runner is
unavailable in this workspace. No approval or product change is implied.

## Findings on `757db753`

`apps/client/app/_layout.tsx` mounts the hook once. `RideMapView.tsx` picks
the style from `resolvedScheme`. In `useDynamicOfflineMap.ts`, reuse,
creation and metadata always use `MAP_STYLE_LIGHT`. A second problem
survives a simple style substitution. `shouldReresolve` gates work by
location alone, so the 45-second poll skips a stationary rider after a
successful lookup. A third gap is that connectivity is checked only before
the asynchronous location and region reads.

| Scenario | Observed with a stubbed manager | Expected under D22 |
| --- | --- | --- |
| Light, same point on the next tick | One light request and one region read | Pass |
| Existing legacy light pack without metadata | Reused, recorded as light | Pass |
| Dark on startup | Requests light | Request dark only |
| Existing matching dark pack on dark restart | Calls delete on the dark pack | Keep the pack without downloading again |
| Light to dark, no movement, two polls | Only the original light request | Refresh once for dark |
| Switch offline, then reconnect at the same point | Preserves light offline, never refreshes after reconnect | Request dark once when online |
| Switch during a delayed region lookup | Requests light when the response arrives | Request dark only |
| Switch and disconnect during the lookup | Attempts a light download after disconnection | Defer and request dark on recovery |

The existing dark pack is a forward-compatibility fixture. Current releases
download light. The probe measures only the requested operations. Native deletion,
transfer size and rendering from device cache remain unverified.

## Proposed change for independent review

1. Keep the active theme aligned with the rider map. Derive the requested
   style from the same resolved scheme, preserving the app override and
   the system theme default. Do not choose a new style URL in this change.
2. Keep the last successfully handled point **and** style. For an unchanged
   style, retain the current cell and 5 km thresholds. A changed theme must
   bypass that location-only check. Leave failures retryable. Serialize
   work before the first async read and recheck the latest theme, online
   state and mounted state after awaits, especially before deletion and
   creation. Avoid two concurrent downloads during rapid toggles.
3. Pass the requested style through comparison, creation and persistence.
   Keep the legacy assumption of light only for packs without style metadata.
   Use the existing bounds, zoom and 5,500-tile budget. Keep only the active
   download policy. Preserve the last usable pack on offline transitions.
4. Review replacement semantics before coding. The installed RNMapbox
   manager rejects duplicate names. Do not trade a working pack for a
   failed download or assume request acceptance means complete. Verify the
   replacement strategy against the tile ceiling and failure recovery.
   An offline fallback to a cached theme would involve the renderer and
   needs separate review. Never claim the missing style is cached.
5. Move these cases to the hook suite with the approved implementation.
   Add failed replacement, unmount and rapid toggle cases. Recheck LRU
   eviction and metadata on the real SDK. Keep delivery 5 and the provider
   measurements in #1568 separate.

## Device validation still required

Use a QA build and one synthetic location. Record app build, OS, style,
cell, zoom 10–16, pack completion, tile count, transfer bytes and disk
delta. Compare light and dark separately. Change the phone theme while
stationary, both online and offline, and restore connectivity. Validate
the new pack before cutting connectivity again. Adapt steps 4 and 5 of
[the offline QA guide](../../QA_OFFLINE_MAP_DRIVER.md). Check previously
unseen streets inside the downloaded bounds, then outside all downloaded
areas. Simply revisiting a viewed street can hit the ambient cache.

## Reproduction

From the repository root with dependencies installed, run the following
in Bash. It extracts the test below into a temporary Vitest directory,
then removes only the generated file and directory. Expect a nonzero exit
on this baseline. Six cases failed and two controls passed. The existing
mapStyles and offlineRegion suites passed 26 tests. The homeThemeToggle,
themeSync and themeRestore suites passed 34. Network access and native
downloads are unnecessary.

```sh
(
  set -eu
  plan=docs/superpowers/plans/2026-12-20-tg8-rider-offline-theme.md
  dir=$(mktemp -d apps/client/src/hooks/__tests__/tg8D22.XXXXXX)
  testfile="$dir/themeDownload.test.tsx"
  trap 'rm -f "$testfile"; rmdir "$dir"' EXIT
  awk '/^```tsx$/{p=1;next} /^```$/{p=0} p' "$plan" > "$testfile"
  (cd apps/client && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 "${testfile#apps/client/}")
)
```

```tsx
import { act } from 'react';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { renderScreen } from '@tricigo/screen-test/dom';
import { MAP_STYLE_LIGHT as light, MAP_STYLE_DARK as dark } from '@tricigo/utils';
import { themeStore } from '@/stores/theme.store';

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
  themeStore.getState().setMode('system');
  themeStore.getState().setSystemScheme('light');
  await AsyncStorage.setItem('last_known_location', JSON.stringify({ latitude: 23.13, longitude: -82.36 }));
});

function Root() {
  useDynamicOfflineMap();
  return null;
}
const phone = async (mode: 'light' | 'dark') => {
  await act(async () => themeStore.getState().setSystemScheme(mode));
  expect(themeStore.getState().resolvedScheme).toBe(mode);
};
const poll = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(45_000); });
};
const requests = () => manager.createPack.mock.calls.map(([p]) => p.styleURL);
const stored = async () => JSON.parse((await AsyncStorage.getItem(key)) ?? '{}')[region.cellKey]?.styleURL;

it('creates light once while the rider stays still', async () => {
  await renderScreen(Root);
  await poll();
  expect(requests()).toEqual([light]);
  expect(await stored()).toBe(light);
  expect(lookup).toHaveBeenCalledTimes(1);
});

it('adopts a legacy light pack without a redundant download', async () => {
  packs.set(region.cellKey, { name: region.cellKey, styleURL: light });
  await renderScreen(Root);
  expect(await stored()).toBe(light);
  expect(manager.deletePack).not.toHaveBeenCalled();
  expect(requests()).toEqual([]);
});

it('starts in dark mode without downloading light first', async () => {
  await phone('dark');
  await renderScreen(Root);
  expect(requests()).toEqual([dark]);
  expect(await stored()).toBe(dark);
});

it('keeps an existing matching dark pack on a dark restart', async () => {
  await phone('dark');
  packs.set(region.cellKey, { name: region.cellKey, styleURL: dark });
  await AsyncStorage.setItem(key, JSON.stringify({ [region.cellKey]: { styleURL: dark, tiles: 800, lastUsedAt: 0 } }));
  await renderScreen(Root);
  expect(manager.deletePack).not.toHaveBeenCalled();
  expect(requests()).toEqual([]);
  expect(await stored()).toBe(dark);
});

it('responds to a theme switch without requiring GPS movement', async () => {
  await renderScreen(Root);
  await phone('dark');
  await poll();
  await poll();
  expect(requests()).toEqual([light, dark]);
  expect(await stored()).toBe(dark);
});

it('keeps light while offline and refreshes once when connectivity returns', async () => {
  await renderScreen(Root);
  online = false;
  await phone('dark');
  await poll();
  expect(requests()).toEqual([light]);
  expect(manager.deletePack).not.toHaveBeenCalled();
  expect(await stored()).toBe(light);
  online = true;
  await poll();
  expect(requests()).toEqual([light, dark]);
  expect(await stored()).toBe(dark);
});

it('uses the latest theme if a pending region lookup completes after a switch', async () => {
  let release!: (value: typeof region) => void;
  lookup.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await renderScreen(Root);
  expect(lookup).toHaveBeenCalledTimes(1);
  await phone('dark');
  await act(async () => release(region));
  await poll();
  expect(requests()).toEqual([dark]);
  expect(await stored()).toBe(dark);
});

it('defers a pending lookup result if offline at the time of the theme change', async () => {
  let release!: (value: typeof region) => void;
  lookup.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await renderScreen(Root);
  online = false;
  await phone('dark');
  await act(async () => release(region));
  expect(requests()).toEqual([]);
  expect(await stored()).toBeUndefined();
  online = true;
  await poll();
  expect(requests()).toEqual([dark]);
  expect(await stored()).toBe(dark);
});
```
