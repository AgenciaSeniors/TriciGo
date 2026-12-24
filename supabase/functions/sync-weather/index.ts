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
import {
  conditionOf, DEFAULT_COLD_MULTIPLIER, DEFAULT_COLD_THRESHOLD_C, HAVANA_POINTS, parseConfigNumber, surgeBounds,
} from '../_shared/weather-rules.ts';

export { HAVANA_POINTS };

const ALLOWED_ORIGINS = (Deno.env.get('ALLOWED_ORIGINS') ?? '').split(',').map(s => s.trim()).filter(Boolean);
function getCorsHeaders(req: Request) {
  const origin = req.headers.get('Origin') ?? '';
  const allowedOrigin = ALLOWED_ORIGINS.includes(origin) ? origin : '';
  return { 'Access-Control-Allow-Origin': allowedOrigin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type' };
}

interface Reading {
  code: number;
  description: string;
  temp: number;
  rain1h: number;
  point: string;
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
    let cond = conditionOf(weather.code, weather.rain1h);
    for (const r of readings.slice(1)) {
      const c = conditionOf(r.code, r.rain1h);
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

    multiplier = surgeBounds(multiplier);

    const temp = isCold ? coldest : weather.temp;
    const points = { point: weather.point, points_ok: readings.length, points_total: HAVANA_POINTS.length };
    await writeState(multiplier, { condition, description: weather.description, temp, code: weather.code, reason, ...points });

    return new Response(JSON.stringify({ ok: true, weather: { code: weather.code, description: weather.description, temp, condition, multiplier, ...points } }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (err) {
    return new Response(JSON.stringify({ ok: false, error: String(err) }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
