import { act, useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { flush, getButton, press, renderScreen } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { useWeather } from '@/hooks/useWeather';

const key = '@tricigo/weather_cache';
const a = { latitude: 23.1, longitude: -82.4 };
const b = { latitude: 22.5, longitude: -80.1 };
const observation = (temp: unknown) => Response.json({
  current_condition: [{ temp_C: temp, weatherCode: '113', weatherDesc: [{ value: 'Clear' }] }],
});
const readCache = async () => JSON.parse((await AsyncStorage.getItem(key)) ?? 'null');
const request = vi.fn<() => Promise<Response>>();

function WeatherProbe() {
  const [coords, setCoords] = useState<typeof a | null>(a);
  const { data, loading } = useWeather(coords);
  return <>
    <button onClick={() => setCoords(b)}>Move</button>
    <button onClick={() => setCoords(null)}>Lose position</button>
    <output>{data ? [data.tempC, data.city].join(' ') : 'hidden'}{loading ? ' pending' : ''}</output>
  </>;
}

beforeEach(() => {
  request.mockReset().mockResolvedValue(new Response(null, { status: 503 }));
  vi.stubEnv('EXPO_PUBLIC_MAPBOX_TOKEN', '');
  vi.stubGlobal('fetch', request);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

async function start() {
  const { container } = await renderScreen(WeatherProbe);
  await flush();
  return () => container.querySelector('output')?.textContent?.trim();
}

async function seed(tempC: number | null = 27) {
  await AsyncStorage.setItem(key, JSON.stringify({
    lat: a.latitude, lon: a.longitude, cachedAt: Date.now(),
    tempC, description: 'Clear', conditionCode: 800, city: 'Provincia de La Habana',
  }));
}

it('hides the cached city while replacing the position and after a failed lookup', async () => {
  await seed();
  let resolve!: (r: Response) => void;
  request.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const output = await start();
  expect(output()).toBe('27 La Habana');
  expect(request).not.toHaveBeenCalled();
  await press(getButton('Move'));
  expect(output()).toBe('hidden pending');
  await act(async () => { resolve(new Response(null, { status: 503 })); });
  await flush();
  expect(output()).toBe('hidden');
});

it('hides the observation when no position is available', async () => {
  await seed();
  const output = await start();
  await press(getButton('Lose position'));
  expect(output()).toBe('hidden');
  expect(request).not.toHaveBeenCalled();
});

it('clears the spinner on location loss and ignores a late weather result', async () => {
  let resolve!: (r: Response) => void;
  request.mockReturnValueOnce(new Promise(r => { resolve = r; }));
  const output = await start();
  expect(output()).toBe('hidden pending');
  await press(getButton('Lose position'));
  await act(async () => { resolve(observation('29')); });
  await flush();
  expect(output()).toBe('hidden');
  expect(await readCache()).toBeNull();
});

it.each([undefined, ' ', 'missing', '27bad'])('does not invent a reading for %j', async temp => {
  request.mockResolvedValueOnce(observation(temp));
  const output = await start();
  expect(output()).toBe('hidden');
  expect(await readCache()).toBeNull();
});

it.each(['0', -1.5])('retains a valid value of %j', async temp => {
  request.mockResolvedValueOnce(observation(temp));
  const output = await start();
  expect(output()).toBe(String(temp));
  expect((await readCache()).tempC).toBe(Number(temp));
});

it('replaces cached null temperatures with a valid observation', async () => {
  await seed(null);
  request.mockResolvedValueOnce(observation('23.5'));
  const output = await start();
  expect(output()).toBe('23.5');
  expect((await readCache()).tempC).toBe(23.5);
});

it('rechecks expiration on focus and uses a fresh cache without a network call', async () => {
  await seed();
  const output = await start();
  await act(async () => { refocusScreens(); });
  await flush();
  expect(request).not.toHaveBeenCalled();
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now + 30 * 60_000);
  request.mockResolvedValueOnce(observation('26'));
  await act(async () => { refocusScreens(); });
  await flush();
  expect(request).toHaveBeenCalledTimes(1);
  expect(output()).toBe('26');
});
