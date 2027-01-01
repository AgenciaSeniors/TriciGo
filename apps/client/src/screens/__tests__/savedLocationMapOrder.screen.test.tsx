import { createRequire } from 'node:module';
import { act, useState } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';

type Click = (event: { lngLat: { lat: number; lng: number } }) => Promise<void>;
let click: Click | undefined;

// Only the web surface is simulated. Keep the component, its event listener
// lifecycle and the reverse lookup real, with controlled HTTP responses.
const moveCamera = vi.fn();
class FakeMap {
  flyTo = moveCamera;
  addControl() {}
  getCanvas() { return document.createElement('canvas'); }
  on(name: string, handler: Click) { if (name === 'click') click = handler; }
  off(name: string, handler: Click) { if (name === 'click' && click === handler) click = undefined; }
  remove() {}
}
class FakeMarker {
  setLngLat() { return this; }
  addTo() { return this; }
  remove() {}
}

const originalPlatform = Platform.OS;
let MapView: typeof import('@/components/SavedLocationsMapWeb').default;
let restoreMap: () => void;
beforeAll(async () => {
  Object.assign(Platform, { OS: 'web' });
  // Without a token there is no map to tap.
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', 'pk.test');
  // The Expo component uses a web-only CommonJS require.
  const sdk = createRequire(import.meta.url)('mapbox-gl');
  const { Map, Marker, NavigationControl, accessToken } = sdk;
  restoreMap = () => Object.assign(sdk, { Map, Marker, NavigationControl, accessToken });
  Object.assign(sdk, { Map: FakeMap, Marker: FakeMarker, NavigationControl: class {} });
  MapView = (await import('@/components/SavedLocationsMapWeb')).default;
});
afterAll(() => {
  Object.assign(Platform, { OS: originalPlatform });
  restoreMap?.();
  vi.unstubAllEnvs();
});

// Use separate cells so the reverse lookup cache never answers a later test.
let latitude = 23.10;
async function mountPicker() {
  const backend = installFakeSupabase();
  const replies = new Map<number, Promise<Response>>();
  backend.onPath('/rest/v1/rpc/', () => json([]));
  backend.onPath('/rest/v1/rpc/get_nearest_cross_streets', req =>
    replies.get((req.body as { p_lat: number }).p_lat)!,
  );
  const selected = vi.fn();
  let setActive: (value: boolean) => void;
  function Picker() {
    const [active, set] = useState(true);
    setActive = set;
    return <MapView locations={[]} selectMode={active} onMapClick={selected} />;
  }
  const screen = await renderScreen(Picker);
  function tap() {
    latitude += 0.002;
    const lat = Number(latitude.toFixed(3));
    const lng = -82.38;
    let send: (response: Response) => void;
    replies.set(lat, new Promise(resolve => { send = resolve; }));
    const done = click!({ lngLat: { lat, lng } });
    return {
      lat, lng,
      async reply(street: string) {
        send(json([{ main_street: street, cross_streets: ['Uno', 'Dos'] }]));
        await done;
      },
    };
  }
  return { selected, tap, active: (value: boolean) => act(() => setActive(value)), unmount: screen.unmount };
}

describe('Saved locations in the Expo web map', () => {
  it('keeps the tapped point when the saved camera hint arrives during reverse lookup', async () => {
    moveCamera.mockClear();
    let resolve!: (value: string) => void;
    const read = vi.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => new Promise<string>((done) => { resolve = done; }));
    try {
      const { tap, selected } = await mountPicker();
      const point = tap();
      expect(read).toHaveBeenCalledWith('last_known_location');
      await act(async () => { resolve(JSON.stringify({ latitude: 23.046, longitude: -81.578 })); });
      expect(moveCamera).not.toHaveBeenCalled();
      await point.reply('Central');
      expect(selected.mock.calls).toEqual([[point.lat, point.lng, expect.stringContaining('Central')]]);
    } finally {
      read.mockRestore();
    }
  });

  it('reports the address and coordinates of a single tap', async () => {
    const { tap, selected } = await mountPicker();
    const point = tap();
    await point.reply('Central');
    expect(selected.mock.calls).toEqual([[point.lat, point.lng, expect.stringContaining('Central')]]);
  });

  it.each(['older', 'newer'])('keeps the last tap when the %s lookup returns first', async order => {
    const { tap, selected } = await mountPicker();
    const first = tap();
    const last = tap();
    if (order === 'older') {
      await first.reply('Primera');
      expect(selected).not.toHaveBeenCalled();
    }
    await last.reply('Última');
    if (order === 'newer') await first.reply('Primera');
    expect(selected.mock.calls).toEqual([[last.lat, last.lng, expect.stringContaining('Última')]]);
  });

  it('ignores the previous selection after leaving and reopening the picker', async () => {
    const { tap, active, selected } = await mountPicker();
    const pending = tap();
    await active(false);
    await active(true);
    await pending.reply('Anterior');
    expect(selected).not.toHaveBeenCalled();
    const fresh = tap();
    await fresh.reply('Nueva');
    expect(selected.mock.calls).toEqual([[fresh.lat, fresh.lng, expect.stringContaining('Nueva')]]);
  });

  it('does not notify a form after the map unmounts', async () => {
    const { tap, selected, unmount } = await mountPicker();
    const pending = tap();
    await unmount();
    await pending.reply('Anterior');
    expect(selected).not.toHaveBeenCalled();
  });
});
