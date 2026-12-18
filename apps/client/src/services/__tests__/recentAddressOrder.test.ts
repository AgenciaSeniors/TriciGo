import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { recentAddressService as recents, type RecentAddress } from '../recentAddresses';

const key = '@tricigo/recent_addresses';
let raw: string | null;
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async () => raw),
    setItem: vi.fn(async (_key: string, value: string) => { raw = value; }),
    removeItem: vi.fn(async () => { raw = null; }),
  },
}));

beforeEach(() => { raw = null; });
afterEach(() => { vi.clearAllMocks(); });

const pickup = () => recents.add('Calle de prueba #10', 23.12, -82.4, 'Portón azul');
const dropoff = () => recents.add('Plaza de prueba', 23.15, -82.39, 'Entrada norte');
const saved = (): RecentAddress[] => JSON.parse(raw ?? '[]');

it('retains both endpoints and their notes when booking saves them together', async () => {
  // useRide calls both methods in the same turn.
  await Promise.all([pickup(), dropoff()]);
  expect(saved().map(r => [r.address, r.notes])).toEqual([
    ['Plaza de prueba', 'Entrada norte'],
    ['Calle de prueba #10', 'Portón azul'],
  ]);
  expect(await recents.getAll()).toEqual(saved());
});

it('keeps the last ten calls in reverse order under overlapping additions', async () => {
  await Promise.all(Array.from({ length: 12 }, (_, i) => recents.add('Prueba ' + i, 23 + i / 100, -82)));
  expect(saved().map(r => r.address)).toEqual(Array.from({ length: 10 }, (_, i) => 'Prueba ' + (11 - i)));
});

it('does not let an older add undo a subsequent clear', async () => {
  await Promise.all([pickup(), recents.clear()]);
  expect(raw).toBeNull();
  expect(await recents.getAll()).toEqual([]);
});

it('does not let a delayed cleanup erase the next selection', async () => {
  raw = JSON.stringify([{ address: 'Invalid', latitude: null, longitude: -82 }]);
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  vi.mocked(AsyncStorage.setItem).mockImplementationOnce(async (_, value) => {
    await gate;
    raw = value;
  });
  const reading = recents.getAll();
  const writing = pickup();
  await new Promise(resolve => setTimeout(resolve, 0));
  release();
  await Promise.all([reading, writing]);
  expect(saved().map(r => r.address)).toEqual(['Calle de prueba #10']);
});

it('preserves history if the read before an add fails', async () => {
  await pickup();
  vi.mocked(AsyncStorage.getItem).mockRejectedValueOnce(new Error('Storage unavailable'));
  await dropoff();
  expect(saved().map(r => r.address)).toContain('Calle de prueba #10');
});

it('can save after a failed write', async () => {
  vi.mocked(AsyncStorage.setItem).mockRejectedValueOnce(new Error('Storage unavailable'));
  await pickup();
  await dropoff();
  expect(saved().map(r => r.address)).toEqual(['Plaza de prueba']);
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(key, raw);
});

it('retains different house numbers eleven metres apart with separate notes', async () => {
  await pickup();
  await recents.add('Calle de prueba #12', 23.1201, -82.4, 'Puerta roja');
  expect(saved().map(r => [r.address, r.notes])).toEqual([
    ['Calle de prueba #12', 'Puerta roja'],
    ['Calle de prueba #10', 'Portón azul'],
  ]);
});

it('replaces an equivalent nearby address with its latest notes', async () => {
  await recents.add('Plaza del Árbol, Cuba', 23.12, -82.4, 'Puerta vieja');
  await recents.add('plaza del arbol', 23.1201, -82.4, 'Puerta nueva');
  expect(saved()).toHaveLength(1);
  expect(saved()[0]?.notes).toBe('Puerta nueva');
});

it('keeps a matching name in two distant places', async () => {
  await pickup();
  await recents.add('Calle de prueba #10', 23.55, -82.4);
  expect(saved()).toHaveLength(2);
});
