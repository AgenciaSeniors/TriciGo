/**
 * The theme a map draws, step by step, with packs that say what the test says. How the
 * packs get there is in useDynamicOfflineMap.test.tsx and in packages/utils.
 */
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import { useDrawableTheme } from '@tricigo/utils/useDrawableTheme';

type Theme = 'light' | 'dark';
const HERE = 'cell_192_-687';
const THERE = 'cell_166_-632';

let snapshot: { cellKey: string | null; ready: { theme: Theme; cellKey: string; unsure?: boolean }[] };
let listeners: Set<() => void>;
let cut: number | null;
let online: boolean;
let map: ReturnType<typeof useDrawableTheme>;
const said = vi.fn<(theme: Theme, drew: boolean) => void>();
const packs = {
  subscribe: (listener: () => void) => { listeners.add(listener); return () => void listeners.delete(listener); },
  getSnapshot: () => snapshot,
  cutOff: () => cut,
  drewWithoutSignal: said,
};
let render: () => void = () => {};

function Map({ wanted }: { wanted: Theme }) {
  map = useDrawableTheme(packs, wanted, online);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  snapshot = { cellKey: HERE, ready: [] };
  listeners = new Set();
  cut = 1;
  online = false;
  said.mockReset();
});
afterEach(() => vi.useRealTimers());

const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const packsOf = (...ready: typeof snapshot.ready) => act(async () => {
  snapshot = { ...snapshot, ready };
  listeners.forEach((listener) => listener());
});
const loaded = () => act(async () => map.onStyleLoaded());
/** The apps hear of their own signal on their own; here the map is drawn again with it. */
const signal = (is: boolean) => act(async () => {
  online = is;
  cut = is ? null : (cut ?? 0) + 2;
  snapshot = { ...snapshot };
  render();
});
const open = async (wanted: Theme) => {
  await renderScreen(Map, { wanted });
  render = () => listeners.forEach((listener) => listener());
};
const pack = (theme: Theme, cellKey = HERE, unsure = false) => ({ theme, cellKey, ...(unsure ? { unsure } : {}) });

describe('a style that does not come without signal', () => {
  it('gives way to the other theme, also when neither pack is sure, and the packs hear of it once', async () => {
    snapshot.ready = [pack('light', HERE, true), pack('dark', HERE, true)];
    await open('dark');
    await pass(14_900);
    expect(map.mapTheme).toBe('dark');
    expect(said).not.toHaveBeenCalled();
    await pass(200);
    expect(map.mapTheme).toBe('light');
    await loaded();
    await pass(60_000);
    expect(map.mapTheme).toBe('light');
    expect(said.mock.calls.filter(([, drew]) => !drew)).toEqual([['dark', false]]);
  });

  it('is asked for no more than once each when neither comes: the map ends in the theme of the person', async () => {
    snapshot.ready = [pack('light'), pack('dark')];
    await open('dark');
    await pass(16_000);
    await pass(16_000);
    expect(map.mapTheme).toBe('dark');
    await pass(60_000);
    expect(said.mock.calls).toEqual([['dark', false], ['light', false]]);
  });

  it('has its chance again after there was signal', async () => {
    snapshot.ready = [pack('light'), pack('dark')];
    await open('dark');
    await pass(16_000);
    expect(map.mapTheme).toBe('light');
    await signal(true);
    expect(map.mapTheme).toBe('dark');
    await loaded();
    await signal(false);
    snapshot = { cellKey: THERE, ready: [pack('light', THERE), pack('dark', THERE)] };
    await act(async () => render());
    expect(map.mapTheme).toBe('dark');
  });

  it('is not given up while there is signal, however long it takes', async () => {
    online = true;
    cut = null;
    snapshot.ready = [pack('light')];
    await open('dark');
    await pass(10 * 60_000);
    expect(said).not.toHaveBeenCalled();
  });
});

describe('a style that came without any network', () => {
  it('is said to be on the phone when its pack is', async () => {
    await open('dark');
    await loaded();
    expect(said).not.toHaveBeenCalled(); // the packs of the phone have not been read yet
    await packsOf(pack('dark'));
    expect(said.mock.calls).toEqual([['dark', true]]);
  });

  it('says nothing of a pack that comes with the signal, nor in the next cut', async () => {
    await open('dark');
    await loaded();
    await signal(true);
    await packsOf(pack('dark'));
    await signal(false);
    await pass(60_000);
    expect(said).not.toHaveBeenCalled();
  });

  it('says nothing if the network was there in between', async () => {
    snapshot.ready = [pack('dark')];
    await open('dark');
    cut = 2; // it came and went, and nobody drew anything
    await loaded();
    expect(said).not.toHaveBeenCalled();
  });
});
