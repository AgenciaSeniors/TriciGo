// TG-90: independent of sync-weather; a failed forecast never changes today's surcharge.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { getServiceKey, isServiceKeyToken } from '../_shared/service-key.ts';
import { readServiceAreas } from '../_shared/service-areas.ts';

interface ForecastReading {
  slot_start: string;
  multiplier: number;
  pop: number;
  condition: string;
  point: string;
  code: number;
}
const record = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

// Same OpenWeather cuts as sync-weather. No manual rain and no current temperature.
function conditionOf(code: number, rain3h: number): [string, number] {
  if (code >= 200 && code <= 232) return ['storm', 2.2];
  if (code >= 300 && code <= 302) return ['drizzle', 1.3];
  if ((code >= 310 && code <= 321) || (code >= 500 && code <= 501) || (code >= 520 && code <= 531)) return ['rain', 1.7];
  if (code >= 502 && code <= 504) return ['heavy_rain', 2];
  if (code === 511 || code === 771 || code === 781) return ['extreme', 2.2];
  const hourly = rain3h / 3;
  if (hourly >= 7.6) return ['heavy_rain', 2];
  if (hourly >= 0.5) return ['rain', 1.7];
  if (hourly > 0) return ['drizzle', 1.3];
  return ['clear', 1];
}

export function parseSlots(data: unknown, point: string): ForecastReading[] {
  if (!record(data) || !Array.isArray(data.list)) return [];
  const slots: ForecastReading[] = [];
  for (const item of data.list) {
    if (!record(item) || typeof item.dt !== 'number' || !Number.isFinite(item.dt) || item.dt % 10800 !== 0
      || typeof item.pop !== 'number' || !Number.isFinite(item.pop) || item.pop < 0 || item.pop > 1
      || !Array.isArray(item.weather) || !record(item.weather[0]) || typeof item.weather[0].id !== 'number') continue;
    const code = item.weather[0].id;
    const amount = record(item.rain) && typeof item.rain['3h'] === 'number' ? item.rain['3h'] : 0;
    const [condition, multiplier] = conditionOf(code, Number.isFinite(amount) ? amount : 0);
    slots.push({ slot_start: new Date(item.dt * 1000).toISOString(), multiplier, pop: Math.floor(item.pop * 100 + 1e-9) / 100, condition, point, code });
  }
  return slots;
}

export function aggregateSlots(readings: ForecastReading[], fetchedAt: string) {
  const groups = new Map<string, ForecastReading[]>();
  for (const r of readings) groups.set(r.slot_start, [...(groups.get(r.slot_start) ?? []), r]);
  const applied = (r: ForecastReading) => r.pop >= 0.5 ? r.multiplier : 1;
  const advisory = (r: ForecastReading) => r.pop >= 0.3 ? r.multiplier : 1;
  return [...groups].map(([slot_start, group]) => {
    // Keep the probability and condition of the SAME point; never combine an unlikely storm
    // with another point's high probability of light rain.
    const worst = group.reduce((a, b) => applied(b) > applied(a)
      || (applied(b) === applied(a) && advisory(b) > advisory(a))
      || (applied(b) === applied(a) && advisory(b) === advisory(a) && b.pop > a.pop) ? b : a);
    return { slot_start, multiplier: worst.multiplier, pop: worst.pop, condition: worst.condition,
      point: worst.point, codes: group.map(r => ({ point: r.point, code: r.code, pop: r.pop })), fetched_at: fetchedAt };
  });
}

const json = (status: number, body: Record<string, unknown>) => new Response(JSON.stringify(body),
  { status, headers: { 'Content-Type': 'application/json' } });

Deno.serve(async (req: Request) => {
  if (!isServiceKeyToken(req.headers.get('apikey') ?? '')) return json(401, { error: 'Forbidden' });
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' });
  try {
    const supabase = createClient(Deno.env.get('SUPABASE_URL')!, getServiceKey());
    const { data, error } = await supabase.from('platform_config').select('key, value')
      .in('key', ['openweather_api_key', 'weather_surge_enabled']);
    if (error) return json(500, { error: 'Could not read forecast configuration' });
    const config = new Map((data ?? []).map((r: { key: string; value: unknown }) => [r.key, r.value]));
    if (String(config.get('weather_surge_enabled')).replace(/"/g, '').toLowerCase() === 'false') {
      return json(200, { ok: true, skipped: true, reason: 'disabled' });
    }
    const apiKey = String(config.get('openweather_api_key') ?? '').replace(/"/g, '');
    if (!apiKey || apiKey === 'YOUR_API_KEY') return json(503, { error: 'Forecast key unavailable' });
    const areas = await readServiceAreas(supabase);
    const failed: string[] = [];
    let count = 0;
    let pointsOk = 0;
    await Promise.all(areas.map(async area => {
      try {
        const readings = await Promise.all(area.weather_points.map(async point => {
          try {
            const response = await fetch('https://api.openweathermap.org/data/2.5/forecast?lat=' + point.lat + '&lon=' + point.lng + '&appid=' + encodeURIComponent(apiKey) + '&units=metric',
              { signal: AbortSignal.timeout(10000) });
            return response.ok ? parseSlots(await response.json(), point.name) : [];
          } catch { return []; }
        }));
        const fetchedAt = new Date().toISOString();
        const rows = aggregateSlots(readings.flat(), fetchedAt);
        if (!rows.length) { failed.push(area.slug); return; }
        const havana = area.slug === 'habana';
        const table = havana ? 'weather_forecast_slots' : 'weather_area_forecast_slots';
        const { error: writeError } = await supabase.from(table).upsert(
          havana ? rows : rows.map(r => ({ area: area.slug, ...r })), { onConflict: havana ? 'slot_start' : 'area,slot_start' });
        if (writeError) { failed.push(area.slug); return; }
        let prune = supabase.from(table).delete().lt('slot_start', new Date(Date.parse(fetchedAt) - 6 * 3600000).toISOString());
        if (!havana) prune = prune.eq('area', area.slug);
        const { error: pruneError } = await prune;
        if (pruneError) { failed.push(area.slug); return; }
        count += rows.length;
        pointsOk += readings.filter(r => r.length).length;
      } catch { failed.push(area.slug); }
    }));
    return json(failed.length ? 502 : 200, { ok: !failed.length, slots: count, points_ok: pointsOk, failed });
  } catch {
    // Upstream errors can contain the request URL and its key. Never echo or log them.
    return json(500, { error: 'Forecast synchronization failed' });
  }
});
