import { describe, expect, it } from 'vitest';
import { conditionOf, forecastSlots, type ForecastItem } from './weather-rules.ts';

const at = (hour: number) => Date.UTC(2026, 11, 29, hour) / 1000;
const item = (over: Partial<ForecastItem> = {}): ForecastItem => ({ dt: at(9), code: 800, temp: 27, rain3h: 0, chance: 0, ...over });
const rules = { minRainChancePct: 60, coldThresholdC: 12, coldMultiplier: 1.3 };

describe('the weather of now', () => {
  it('goes by the code, and by the rain that fell when the code says nothing', () => {
    expect(conditionOf(501, 0)).toMatchObject({ multiplier: 1.7, condition: 'rain' });
    expect(conditionOf(803, 2)).toMatchObject({ multiplier: 1.7, condition: 'rain' });
    expect(conditionOf(803, 0)).toMatchObject({ multiplier: 1, condition: 'clear' });
  });
});

describe('forecastSlots', () => {
  it('gives the same multipliers as the weather of now', () => {
    for (const [code, multiplier, condition] of [[301, 1.3, 'drizzle'], [500, 1.7, 'rain'], [502, 2, 'heavy_rain'], [211, 2.2, 'storm'], [800, 1, 'clear']] as const) {
      expect(forecastSlots([[item({ code, chance: 0.9 })]], rules)[0]).toMatchObject({ multiplier, condition });
    }
  });

  it('rain counts from the chance that the team set, and not under it', () => {
    expect(forecastSlots([[item({ code: 500, chance: 0.59 })]], rules)[0]).toMatchObject({ multiplier: 1, condition: 'clear' });
    expect(forecastSlots([[item({ code: 500, chance: 0.6 })]], rules)[0]).toMatchObject({ multiplier: 1.7, rainChancePct: 60 });
    expect(forecastSlots([[item({ code: 500, chance: 0.3 })]], { ...rules, minRainChancePct: 30 })[0]).toMatchObject({ multiplier: 1.7 });
  });

  it('the amount is of three hours: it is compared per hour, as the weather of now', () => {
    // 1.2 mm in three hours is 0.4 an hour: drizzle, and not the rain that 1.2 an hour would be.
    expect(forecastSlots([[item({ code: 804, rain3h: 1.2, chance: 1 })]], rules)[0]).toMatchObject({ condition: 'drizzle', multiplier: 1.3 });
    expect(forecastSlots([[item({ code: 804, rain3h: 24, chance: 1 })]], rules)[0]).toMatchObject({ condition: 'heavy_rain' });
  });

  it('the worst point wins, hour by hour', () => {
    const slots = forecastSlots([
      [item({ code: 800 }), item({ dt: at(12), code: 501, chance: 1 })],
      [item({ code: 211, chance: 0.8 }), item({ dt: at(12), code: 800 })],
    ], rules);
    expect(slots).toHaveLength(2);
    expect(slots[0]).toMatchObject({ slotAt: '2026-12-29T09:00:00.000Z', condition: 'storm', multiplier: 2.2, rainChancePct: 80, points: 2 });
    expect(slots[1]).toMatchObject({ slotAt: '2026-12-29T12:00:00.000Z', condition: 'rain', points: 2 });
  });

  it('a storm that is unlikely does not hide the rain that is likely somewhere else', () => {
    expect(forecastSlots([[item({ code: 211, chance: 0.2 })], [item({ code: 500, chance: 0.7 })]], rules)[0]).toMatchObject({ condition: 'rain', multiplier: 1.7 });
  });

  it('cold counts without a chance, and only when it raises more than the rain', () => {
    expect(forecastSlots([[item({ temp: 11 })]], rules)[0]).toMatchObject({ condition: 'cold', multiplier: 1.3, tempC: 11 });
    expect(forecastSlots([[item({ temp: 11, code: 501, chance: 1 })]], rules)[0]).toMatchObject({ condition: 'rain', multiplier: 1.7 });
    // 0 is a temperature that could not be read, never a cold one (sync-weather).
    expect(forecastSlots([[item({ temp: 0 })]], rules)[0]).toMatchObject({ condition: 'clear', multiplier: 1 });
  });

  it('never leaves 1 to 3', () => {
    expect(forecastSlots([[item({ temp: 5 })]], { ...rules, coldMultiplier: 9 })[0]!.multiplier).toBe(3);
    expect(forecastSlots([[item({ temp: 5 })]], { ...rules, coldMultiplier: 0.2 })[0]!.multiplier).toBe(1);
  });

  it('nothing in, nothing out', () => {
    expect(forecastSlots([], rules)).toEqual([]);
    expect(forecastSlots([[], []], rules)).toEqual([]);
  });
});
