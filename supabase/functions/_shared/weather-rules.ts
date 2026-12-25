// How bad weather raises fares: the one rule for the weather of now (sync-weather) and for the
// forecast that prices a ride scheduled for later (sync-weather-forecast, 00834). The two must never
// disagree, so nothing of this lives in either function.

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
export const DEFAULT_COLD_THRESHOLD_C = 12; // a real "norte"/cold front for Cuba
export const DEFAULT_COLD_MULTIPLIER = 1.3;
/** From this chance of rain on, a forecast raises the price of a scheduled ride. */
export const DEFAULT_MIN_RAIN_CHANCE_PCT = 60;
export const SURGE_MAX = 3.0;

export type Condition = { multiplier: number; reason: string; condition: string };

// The owner's multipliers (TG-168, 2026-12-17): drizzle 1.3; rain and showers 1.7;
// heavy rain 2.0; storm and extreme weather 2.2. Cold stays at its own 1.3.
const DRIZZLE = { multiplier: 1.3, reason: 'weather_drizzle', condition: 'drizzle' };
const RAIN = { multiplier: 1.7, reason: 'weather_rain', condition: 'rain' };
const HEAVY_RAIN = { multiplier: 2.0, reason: 'weather_heavy_rain', condition: 'heavy_rain' };
const STORM = { multiplier: 2.2, reason: 'weather_storm', condition: 'storm' };
const EXTREME = { multiplier: 2.2, reason: 'weather_extreme', condition: 'extreme' };
const CLEAR = { multiplier: 1.0, reason: 'weather_clear', condition: 'clear' };

function conditionFromCode(c: number): Condition {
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

/** An OpenWeather code, and what rains in an hour (mm). */
export function conditionOf(code: number, mmPerHour: number): Condition {
  const byCode = conditionFromCode(code);
  return byCode.multiplier > 1 ? byCode : conditionFromRainAmount(mmPerHour);
}

export function parseConfigNumber(raw: unknown, fallback: number): number {
  if (raw == null) return fallback;
  const n = parseFloat(String(raw).replace(/"/g, ''));
  return Number.isFinite(n) ? n : fallback;
}

/** Between 1 and SURGE_MAX, with two decimals. */
export const surgeBounds = (multiplier: number): number =>
  Math.round(Math.min(Math.max(multiplier, 1.0), SURGE_MAX) * 100) / 100;

/** A step of the 5-day forecast at one point: the three hours that end at `dt` (seconds). */
export interface ForecastItem {
  dt: number;
  code: number;
  /** Celsius; 0 when it could not be read. */
  temp: number;
  /** Millimetres in the three hours. */
  rain3h: number;
  /** 0 to 1. */
  chance: number;
}
export interface ForecastRules {
  minRainChancePct: number;
  coldThresholdC: number;
  coldMultiplier: number;
}
export interface ForecastSlot {
  slotAt: string;
  multiplier: number;
  condition: string;
  /** Of the point that decides; the highest one when nothing raises the fare. */
  rainChancePct: number;
  tempC: number;
  points: number;
}

/** One slot per step, in order. As with the weather of now, the worst point decides; rain that is less
 *  likely than `minRainChancePct` counts as no rain. */
export function forecastSlots(byPoint: readonly (readonly ForecastItem[])[], rules: ForecastRules): ForecastSlot[] {
  const steps = new Map<number, ForecastItem[]>();
  for (const items of byPoint) for (const item of items) steps.set(item.dt, [...(steps.get(item.dt) ?? []), item]);

  const percent = (item: ForecastItem) => Math.round(item.chance * 100);
  return [...steps.entries()].sort(([a], [b]) => a - b).map(([dt, items]) => {
    let chosen: Condition = CLEAR;
    let chance = Math.max(...items.map(percent));
    for (const item of items) {
      const condition = percent(item) >= rules.minRainChancePct ? conditionOf(item.code, item.rain3h / 3) : CLEAR;
      if (condition.multiplier > chosen.multiplier) {
        chosen = condition;
        chance = percent(item);
      }
    }
    const temps = items.map((item) => item.temp).filter((temp) => temp > 0);
    const coldest = temps.length ? Math.min(...temps) : 0;
    const cold = coldest > 0 && coldest <= rules.coldThresholdC && rules.coldMultiplier > chosen.multiplier;
    return {
      slotAt: new Date(dt * 1000).toISOString(),
      multiplier: surgeBounds(cold ? rules.coldMultiplier : chosen.multiplier),
      condition: cold ? 'cold' : chosen.condition,
      rainChancePct: chance,
      tempC: coldest,
      points: items.length,
    };
  });
}
