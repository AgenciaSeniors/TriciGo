// TriciGo — sync-weather (cron */15)
//
// WEATHER-ONLY SURGE. Zone-based and demand-based surge were removed
// (migrations 00375/00376). This function writes a single GLOBAL multiplier
// to platform_config.weather_surge_multiplier (no longer per-zone surge_zones).
// The fare estimate reads it via the get_weather_surge() RPC. Bad weather
// (rain / storm / extreme / cold front) is the only thing that can raise fares.
//
// TG-168 (2026-12-17): the multipliers follow the competition (rain x1.7), and the
// weather is read at several points of Havana, the worst one wins: one point missed
// the rain of 16/12. Rain declared by hand in the panel lives in its own keys
// (weather_manual_surge_until/_multiplier, 00775); get_weather_surge() combines the
// two, and this function never writes them.
//
// BUG-160 + BUG-201 + BUG-199: apikey === env.SUPABASE_SERVICE_ROLE_KEY
// (now sb_secret_*, post legacy revocation). Leaked legacy JWT
// would not match this string-equality check.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean);
function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return { 'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
}

// Weather is sampled at Havana as a national proxy (per-province weather is a
// future enhancement), at five points across the city: a shower often falls on one
// side of it only. Five points every 15 minutes are 480 calls a day, far under
// OpenWeather's free quota (60 a minute, 1,000,000 a month). Cuba's inhabited areas
// never reach 0 °C, so a parsed temp of 0 is treated as "unknown" rather than a real
// cold reading.
export const HAVANA_POINTS: ReadonlyArray<{ name: string; lat: number; lng: number }> = [
  { name: 'centro', lat: 23.137, lng: -82.359 },
  { name: 'playa', lat: 23.112, lng: -82.43 },
  { name: 'boyeros', lat: 22.99, lng: -82.405 },
  { name: 'habana_del_este', lat: 23.16, lng: -82.265 },
  { name: 'arroyo_naranjo', lat: 23.045, lng: -82.34 },
];

// Defaults (overridable via platform_config).
const DEFAULT_COLD_THRESHOLD_C = 12; // a real "norte"/cold front for Cuba
const DEFAULT_COLD_MULTIPLIER = 1.3;
const SURGE_MAX = 3.0;

// The owner's multipliers (TG-168, 2026-12-17): drizzle 1.3; rain and showers 1.7;
// heavy rain 2.0; storm and extreme weather 2.2. Cold stays at its own 1.3.
const DRIZZLE = { multiplier: 1.3, reason: 'weather_drizzle', condition: 'drizzle' };
const RAIN = { multiplier: 1.7, reason: 'weather_rain', condition: 'rain' };
const HEAVY_RAIN = { multiplier: 2.0, reason: 'weather_heavy_rain', condition: 'heavy_rain' };
const STORM = { multiplier: 2.2, reason: 'weather_storm', condition: 'storm' };
const EXTREME = { multiplier: 2.2, reason: 'weather_extreme', condition: 'extreme' };
const CLEAR = { multiplier: 1.0, reason: 'weather_clear', condition: 'clear' };

type Condition = { multiplier: number; reason: string; condition: string };

function getWeatherMultiplier(c: number): Condition {
  if (c >= 200 && c <= 232) return STORM;
  if (c >= 300 && c <= 302) return DRIZZLE;
  if (c >= 310 && c <= 321) return RAIN;
  if (c >= 500 && c <= 501) return RAIN;
  if (c >= 502 && c <= 504) return HEAVY_RAIN;
  if (c === 511) return EXTREME;
  if (c >= 520 && c <= 531) return RAIN;
  if (c === 771 || c === 781) return EXTREME;
  return CLEAR;
}

// OpenWeather sometimes reports rain in the last hour (rain.1h, mm) under a code of
// clouds or mist. Without a rain code, the amount decides: from 0.5 mm/h it is rain,
// from 7.6 mm/h heavy rain (the usual meteorological cut), anything less drizzle.
function conditionFromRainAmount(mmPerHour: number): Condition {
  if (!(mmPerHour > 0)) return CLEAR;
  if (mmPerHour >= 7.6) return HEAVY_RAIN;
  if (mmPerHour >= 0.5) return RAIN;
  return DRIZZLE;
}

interface Reading {
  code: number;
  description: string;
  temp: number;
  rain1h: number;
  point: string;
}

function conditionOf(r: Reading): Condition {
  const byCode = getWeatherMultiplier(r.code);
  return byCode.multiplier > 1 ? byCode : conditionFromRainAmount(r.rain1h);
}

function parseConfigNumber(raw: unknown, fallback: number): number {
  if (raw == null) return fallback;
  const n = parseFloat(String(raw).replace(/"/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

async function fetchOpenWeatherMap(apiKey: string, point: { name: string; lat: number; lng: number }): Promise<Reading | null> {
  try {
    const url = `https://api.openweathermap.org/data/2.5/weather?lat=${point.lat}&lon=${point.lng}&appid=${apiKey}&units=metric`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.weather && data.weather.length > 0) {
      const rain1h = Number(data.rain?.['1h'] ?? 0);
      return {
        code: data.weather[0].id,
        description: data.weather[0].description,
        temp: data.main?.temp ?? 0,
        rain1h: Number.isFinite(rain1h) ? rain1h : 0,
        point: point.name,
      };
    }
    return null;
  } catch { return null; }
}

async function fetchWttrIn(): Promise<Reading | null> {
  try {
    const res = await fetch('https://wttr.in/Havana?format=j1', { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'TriciGo/1.0' } });
    if (!res.ok) return null;
    const data = await res.json();
    const current = data.current_condition?.[0];
    if (!current) return null;
    const wwoCode = parseInt(current.weatherCode, 10);
    const rain1h = parseFloat(current.precipMM);
    return {
      code: mapWwoToOwm(wwoCode),
      description: current.weatherDesc?.[0]?.value ?? 'Unknown',
      temp: parseFloat(current.temp_C) || 0,
      rain1h: Number.isFinite(rain1h) ? rain1h : 0,
      point: 'wttr_havana',
    };
  } catch { return null; }
}

// wttr.in speaks WWO codes. Drizzle must stay drizzle (x1.3): mapping 263/266 to
// light rain charged x1.7 when the fallback was the only source (TG-168 review).
function mapWwoToOwm(w: number): number {
  if (w === 113) return 800;
  if (w === 116) return 802;
  if (w === 119 || w === 122) return 804;
  if (w === 143 || w === 248 || w === 260) return 741;
  if (w === 263) return 300; // patchy light drizzle
  if (w === 266) return 301; // light drizzle
  if ([176,293,296].includes(w)) return 500;
  if ([299,302].includes(w)) return 501;
  if (w === 353) return 520; // light rain shower
  if ([305,308,356,359].includes(w)) return 502;
  if ([200,386,389,392,395].includes(w)) return 211;
  return 800;
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });

  // BUG-199: apikey string-equality vs env var (which is sb_secret_*).
  // Leaked legacy JWT cannot match.
  const serviceRoleKey = getServiceKey();
  const presented = req.headers.get('apikey') ?? '';
  if (!isServiceKeyToken(presented)) {
    return new Response(JSON.stringify({ error: 'Forbidden: sync-weather is internal-only' }),
      { status: 401, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, serviceRoleKey);

    // Persist the single global multiplier + a human-readable status snapshot.
    const writeState = async (multiplier: number, status: Record<string, unknown>) => {
      const now = new Date().toISOString();
      await supabase.from('platform_config').upsert({ key: 'weather_surge_multiplier', value: String(multiplier), updated_at: now });
      await supabase.from('platform_config').upsert({ key: 'weather_last_check', value: JSON.stringify({ ...status, multiplier, checked_at: now }), updated_at: now });
    };

    const { data: configs } = await supabase.from('platform_config').select('key, value')
      .in('key', ['openweather_api_key', 'weather_surge_enabled', 'weather_cold_threshold_c', 'weather_cold_multiplier']);
    const configMap = new Map((configs ?? []).map((c: { key: string; value: unknown }) => [c.key, c.value]));

    // Kill switch → force flat fares (reset multiplier to 1.0) and exit.
    // As get_weather_surge() reads it: the panel saves a string, a JSON false also counts.
    const enabled = String(configMap.get('weather_surge_enabled') ?? '').replace(/"/g, '').toLowerCase();
    if (enabled === 'false') {
      await writeState(1.0, { condition: 'disabled', description: 'weather surge disabled', temp: 0, code: 0, reason: 'disabled' });
      return new Response(JSON.stringify({ ok: true, skipped: true, reason: 'disabled' }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }

    let readings: Reading[] = [];
    const apiKey = String(configMap.get('openweather_api_key') ?? '').replace(/"/g, '');
    if (apiKey && apiKey !== 'YOUR_API_KEY') {
      const all = await Promise.all(HAVANA_POINTS.map((p) => fetchOpenWeatherMap(apiKey, p)));
      readings = all.filter((r): r is Reading => r !== null);
    }
    if (readings.length === 0) {
      const fallback = await fetchWttrIn();
      if (fallback) readings = [fallback];
    }
    if (readings.length === 0) return new Response(JSON.stringify({ ok: false, error: 'All weather sources failed' }), { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

    const coldThreshold = parseConfigNumber(configMap.get('weather_cold_threshold_c'), DEFAULT_COLD_THRESHOLD_C);
    const coldMultiplier = parseConfigNumber(configMap.get('weather_cold_multiplier'), DEFAULT_COLD_MULTIPLIER);

    // The worst point decides; on a tie, the first one in HAVANA_POINTS.
    let weather = readings[0];
    let cond = conditionOf(weather);
    for (const r of readings.slice(1)) {
      const c = conditionOf(r);
      if (c.multiplier > cond.multiplier) {
        weather = r;
        cond = c;
      }
    }
    let multiplier = cond.multiplier;
    let reason = cond.reason;
    let condition = cond.condition;

    // Cold front ("mucho frío"): low temperature raises surge on its own, at the
    // coldest point. A temp of 0 means the source failed to parse it, so it is
    // ignored (never cold).
    const temps = readings.map((r) => r.temp).filter((t) => t > 0);
    const coldest = temps.length > 0 ? Math.min(...temps) : 0;
    const isCold = coldest > 0 && coldest <= coldThreshold;
    if (isCold && coldMultiplier > multiplier) {
      multiplier = coldMultiplier;
      reason = 'weather_cold';
      condition = 'cold';
    }

    multiplier = Math.min(Math.max(multiplier, 1.0), SURGE_MAX);
    multiplier = Math.round(multiplier * 100) / 100;

    const temp = isCold ? coldest : weather.temp;
    const points = { point: weather.point, points_ok: readings.length, points_total: HAVANA_POINTS.length };
    await writeState(multiplier, { condition, description: weather.description, temp, code: weather.code, reason, ...points });

    return new Response(JSON.stringify({ ok: true, weather: { code: weather.code, description: weather.description, temp, condition, multiplier, ...points } }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
