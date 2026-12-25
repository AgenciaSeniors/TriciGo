// TriciGo — sync-weather-forecast (hourly cron, 00834)
//
// A ride scheduled for later is priced with the weather of its own hour, not with the one of the
// moment it is booked. This function reads OpenWeather's 5-day forecast (steps of 3 hours, free plan,
// the key sync-weather already uses) at the same five points of Havana and stores one row per step in
// weather_forecast. get_weather_surge_at() reads it. The weather of now stays with sync-weather, and
// the rule of both is _shared/weather-rules.ts.
//
// A step needs three of the five points: with fewer, the storm may be where nobody answered, and 00835
// lowers prices with this. Without them it writes nothing: the rows that are there serve until they are
// 6 hours old, and after that a scheduled ride has no weather surcharge. The 502 is what check_cron_http_failures sees.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import {
  DEFAULT_COLD_MULTIPLIER, DEFAULT_COLD_THRESHOLD_C, DEFAULT_MIN_RAIN_CHANCE_PCT, forecastSlots, HAVANA_POINTS, parseConfigNumber,
  type ForecastItem,
} from '../_shared/weather-rules.ts';

const MIN_POINTS = 3;

const number = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** null when the step does not say when it is or what the sky does. */
function readStep(raw: unknown): ForecastItem | null {
  const step = raw as { dt?: unknown; weather?: { id?: unknown }[]; main?: { temp?: unknown }; rain?: { '3h'?: unknown }; pop?: unknown } | null;
  const code = step?.weather?.[0]?.id;
  if (typeof step?.dt !== 'number' || typeof code !== 'number') return null;
  return { dt: step.dt, code, temp: number(step.main?.temp), rain3h: number(step.rain?.['3h']), chance: Math.min(Math.max(number(step.pop), 0), 1) };
}

/** null when the point did not answer. */
async function readPoint(apiKey: string, point: { lat: number; lng: number }): Promise<ForecastItem[] | null> {
  try {
    const url = `https://api.openweathermap.org/data/2.5/forecast?lat=${point.lat}&lon=${point.lng}&appid=${apiKey}&units=metric`;
    const res = await fetch(url, { signal: AbortSignal.timeout(10000) });
    if (!res.ok) return null;
    const { list } = await res.json();
    const steps = Array.isArray(list) ? list.map(readStep).filter((step): step is ForecastItem => step !== null) : [];
    return steps.length ? steps : null;
  } catch {
    return null;
  }
}

Deno.serve(async (req) => {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  if (!isServiceKeyToken(req.headers.get('apikey') ?? '')) return json({ error: 'Forbidden: sync-weather-forecast is internal-only' }, 401);

  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey());
    const { data } = await supabase.from('platform_config').select('key, value')
      .in('key', ['openweather_api_key', 'weather_cold_threshold_c', 'weather_cold_multiplier', 'weather_forecast_min_rain_chance_pct']);
    const config = new Map((data ?? []).map((row: { key: string; value: unknown }) => [row.key, row.value]));

    const apiKey = String(config.get('openweather_api_key') ?? '').replace(/"/g, '');
    if (!apiKey || apiKey === 'YOUR_API_KEY') return json({ ok: false, error: 'no OpenWeather key' }, 502);

    const points = (await Promise.all(HAVANA_POINTS.map((point) => readPoint(apiKey, point)))).filter((steps): steps is ForecastItem[] => steps !== null);
    if (points.length < MIN_POINTS) return json({ ok: false, error: 'too few points answered', points_ok: points.length }, 502);

    const chance = parseConfigNumber(config.get('weather_forecast_min_rain_chance_pct'), DEFAULT_MIN_RAIN_CHANCE_PCT);
    const slots = forecastSlots(points, {
      minRainChancePct: chance >= 0 && chance <= 100 ? chance : DEFAULT_MIN_RAIN_CHANCE_PCT,
      coldThresholdC: parseConfigNumber(config.get('weather_cold_threshold_c'), DEFAULT_COLD_THRESHOLD_C),
      coldMultiplier: parseConfigNumber(config.get('weather_cold_multiplier'), DEFAULT_COLD_MULTIPLIER),
    }).filter((slot) => slot.points >= MIN_POINTS);
    if (slots.length === 0) return json({ ok: false, error: 'no step with enough points' }, 502);

    const fetchedAt = new Date().toISOString();
    const { error } = await supabase.from('weather_forecast').upsert(
      slots.map((slot) => ({
        slot_at: slot.slotAt, multiplier: slot.multiplier, condition: slot.condition, rain_chance_pct: slot.rainChancePct,
        temp_c: slot.tempC, points_ok: slot.points, fetched_at: fetchedAt,
      })),
      { onConflict: 'slot_at' },
    );
    if (error) {
      console.error(`[sync-weather-forecast] could not save: ${error.code}`);
      return json({ ok: false, error: 'could not save' }, 502);
    }
    return json({ ok: true, slots: slots.length, points_ok: points.length, points_total: HAVANA_POINTS.length });
  } catch (err) {
    console.error(`[sync-weather-forecast] ${err instanceof Error ? err.name : 'failed'}`);
    return json({ ok: false, error: 'failed' }, 500);
  }
});
