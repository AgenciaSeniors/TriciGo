import { useEffect, useReducer, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { normalizeCubanCityLabel } from '@tricigo/utils';
import { useRefreshOnFocus } from './useRefreshOnFocus';

export type WeatherData = {
  tempC: number;
  description: string;
  conditionCode: number;
  city: string | null;
};

type CacheEntry = WeatherData & { lat: number; lon: number; cachedAt: number };

const CACHE_KEY = '@tricigo/weather_cache';
const CACHE_TTL_MS = 30 * 60 * 1000;
const COORD_TOLERANCE = 0.05;
const FETCH_TIMEOUT_MS = 5000;

function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}

const WWO_TO_OWM: Record<number, number> = {
  113: 800, 116: 802, 119: 804, 122: 804,
  143: 741, 248: 741, 260: 741,
  176: 500, 263: 500, 266: 500, 293: 500, 296: 500,
  299: 501, 302: 501, 305: 502, 308: 502, 356: 502, 359: 502,
  200: 211, 386: 211, 389: 211, 392: 211, 395: 211,
};

function mapWwoToOwm(w: number): number {
  return WWO_TO_OWM[w] ?? 800;
}

async function fetchWeatherFromWttr(lat: number, lon: number): Promise<{ tempC: number; description: string; conditionCode: number } | null> {
  try {
    const url = `https://wttr.in/${lat.toFixed(3)},${lon.toFixed(3)}?format=j1`;
    const res = await fetch(url, {
      signal: timeoutSignal(FETCH_TIMEOUT_MS),
      headers: { 'User-Agent': 'TriciGo/1.0' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    const current = data.current_condition?.[0];
    if (!current) return null;
    const raw = current.temp_C;
    const tempC = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
    if (typeof tempC !== 'number' || !Number.isFinite(tempC)) return null;
    const wwoCode = parseInt(current.weatherCode, 10);
    return {
      tempC,
      description: current.weatherDesc?.[0]?.value ?? '',
      conditionCode: mapWwoToOwm(wwoCode),
    };
  } catch {
    return null;
  }
}

async function fetchCityFromMapbox(lat: number, lon: number): Promise<string | null> {
  const token = process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? '';
  if (!token) return null;
  try {
    const url =
      `https://api.mapbox.com/search/geocode/v6/reverse` +
      `?longitude=${lon}&latitude=${lat}&language=es&types=place,locality&limit=1` +
      `&access_token=${token}`;
    const res = await fetch(url, { signal: timeoutSignal(FETCH_TIMEOUT_MS) });
    if (!res.ok) return null;
    const data = await res.json();
    const feature = data?.features?.[0];
    if (!feature) return null;
    const ctx = feature.properties?.context ?? {};
    const raw = ctx.place?.name || ctx.locality?.name || feature.properties?.name || null;
    return normalizeCubanCityLabel(raw);
  } catch {
    return null;
  }
}

function nearby(entry: CacheEntry, latitude: number, longitude: number): boolean {
  return Number.isFinite(entry.lat) && Number.isFinite(entry.lon)
    && Math.abs(entry.lat - latitude) < COORD_TOLERANCE
    && Math.abs(entry.lon - longitude) < COORD_TOLERANCE;
}

export function useWeather(coords: { latitude: number; longitude: number } | null): { data: WeatherData | null; loading: boolean } {
  const [reading, setReading] = useState<CacheEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [visit, refresh] = useReducer(count => count + 1, 0);
  useRefreshOnFocus(refresh);
  const latitude = coords?.latitude;
  const longitude = coords?.longitude;

  useEffect(() => {
    // Focus starts the first check and revalidates the cache on return.
    if (!visit) return;
    if (latitude == null || longitude == null) {
      setReading(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (cancelled) return;
        if (raw) {
          const cached = JSON.parse(raw) as CacheEntry;
          const age = Date.now() - cached.cachedAt;
          if (age >= 0 && age < CACHE_TTL_MS && nearby(cached, latitude, longitude)
              && Number.isFinite(cached.tempC) && Number.isFinite(cached.conditionCode)) {
            // Older caches may still contain a province or municipality prefix.
            setReading({ ...cached, city: normalizeCubanCityLabel(cached.city) });
            setLoading(false);
            return;
          }
        }
      } catch {
        // Ignore malformed or unavailable storage and try a live observation.
      }

      if (cancelled) return;
      setReading(null);
      setLoading(true);
      try {
        const [weather, city] = await Promise.all([
          fetchWeatherFromWttr(latitude, longitude),
          fetchCityFromMapbox(latitude, longitude),
        ]);
        if (cancelled || !weather) return;
        const entry: CacheEntry = { ...weather, city, lat: latitude, lon: longitude, cachedAt: Date.now() };
        setReading(entry);
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entry)).catch(() => {});
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [latitude, longitude, visit]);

  // Never expose the previous city's reading while storage is still pending.
  if (!coords || !reading || !nearby(reading, coords.latitude, coords.longitude)) {
    return { data: null, loading: !!coords && loading };
  }
  const { tempC, conditionCode, description, city } = reading;
  return { data: { tempC, conditionCode, description, city }, loading };
}
