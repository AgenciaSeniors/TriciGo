import { act, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import MapFitBounds from './MapFitBounds';
import type { PostgisPoint } from '@tricigo/api';
const map = vi.hoisted(() => ({ fitBounds: vi.fn(), setView: vi.fn() }));
vi.mock('react-leaflet', () => ({ useMap: () => map }));
beforeEach(() => vi.clearAllMocks());
it.each([{ points: [] }, { points: [{ latitude: NaN, longitude: 2 }] }, { points: [{ latitude: 91, longitude: -82 }] }])('keeps the viewport with no valid points %j', async ({ points }) => {
  await renderScreen(() => <MapFitBounds points={points} fitKey="initial" />);
  expect(map.fitBounds).not.toHaveBeenCalled(); expect(map.setView).not.toHaveBeenCalled();
});
it('uses a bounded view for one unique point, including coincident points', async () => {
  await renderScreen(() => <MapFitBounds points={[{ latitude: 23, longitude: -82 }, { latitude: 23, longitude: -82 }]} fitKey="initial" />);
  expect(map.setView).toHaveBeenCalledWith([23, -82], 14); expect(map.fitBounds).not.toHaveBeenCalled();
});
it('fits distinct points with padding and a maximum zoom', async () => {
  await renderScreen(() => <MapFitBounds points={[{ latitude: 23, longitude: -82 }, { latitude: 22, longitude: -81 }]} fitKey="initial" />);
  expect(map.fitBounds).toHaveBeenCalledWith([[23, -82], [22, -81]], { padding: [32, 32], maxZoom: 15 });
});
it('frames late first points, preserves a manual pan through polling, then fits an explicit change', async () => {
  let set!: (value: { points: PostgisPoint[]; key: number }) => void;
  function Harness() { const [state, update] = useState<{ points: PostgisPoint[]; key: number }>({ points: [], key: 0 }); set = update; return <MapFitBounds points={state.points} fitKey={state.key} />; }
  await renderScreen(Harness);
  await act(async () => set({ points: [{ latitude: 23, longitude: -82 }], key: 0 }));
  expect(map.setView).toHaveBeenCalledTimes(1);
  // A manual pan belongs to the map; a new poll has no authority to undo it.
  await act(async () => set({ points: [{ latitude: 22, longitude: -81 }], key: 0 }));
  expect(map.setView).toHaveBeenCalledTimes(1);
  await act(async () => set({ points: [{ latitude: 22, longitude: -81 }], key: 1 }));
  expect(map.setView).toHaveBeenLastCalledWith([22, -81], 14); expect(map.setView).toHaveBeenCalledTimes(2);
});
it('refits when a filter returns from an empty selection to its previous points', async () => {
  let set!: (key: number) => void;
  function Harness() { const [key, update] = useState(0); set = update; return <MapFitBounds points={key === 1 ? [] : [{ latitude: 23, longitude: -82 }]} fitKey={key} />; }
  await renderScreen(Harness); await act(async () => set(1)); await act(async () => set(0));
  expect(map.setView).toHaveBeenCalledTimes(2);
});
