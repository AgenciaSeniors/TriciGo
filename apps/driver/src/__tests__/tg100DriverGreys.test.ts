// ============================================================
// TG-100 (what was left) — driver greys drawn on fixed dark surfaces, which the
// driver sees whatever the phone's theme:
// - the map/trip sheets' tertiary text (`midnightEmberMap.text.tertiary`,
//   #6B7F8F) sat at 3.6–4.6:1 on the navy sheets;
// - the inactive tab labels (`neutral-500`, #737373) at 3.9:1 on the dark tab bar.
// The muted marks that shared the map tertiary colour (drop-off dot, past trip
// steps) keep #6B7F8F: they are shapes, not text.
// ============================================================

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { colors, cubanDark, midnightEmberMap } from '@tricigo/theme';
import { contrast } from '../../../client/src/__tests__/contrast';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const AA = 4.5;

describe('driver map tertiary text', () => {
  it.each(Object.entries(midnightEmberMap.bg))('reaches 4.5:1 on map %s', (_name, bg) => {
    expect(contrast(midnightEmberMap.text.tertiary, bg)).toBeGreaterThanOrEqual(AA);
  });

  it('stays a step below secondary', () => {
    const on = midnightEmberMap.bg.elevated;
    expect(contrast(midnightEmberMap.text.secondary, on) / contrast(midnightEmberMap.text.tertiary, on)).toBeGreaterThanOrEqual(1.3);
  });

  it('leaves the muted marks (drop-off dot, past steps) as they were', () => {
    expect(midnightEmberMap.line.muted).toBe('#6B7F8F');
    expect(read('../components/trip/RouteInfoCard.tsx')).toMatch(/const dotDropoff = midnightEmber\.map\.line\.muted;/);
    expect(read('../components/trip/TripStepper.tsx')).toMatch(/isPast\s*\?\s*midnightEmber\.map\.line\.muted/);
  });
});

describe('driver tab bar', () => {
  const layout = read('../../app/(tabs)/_layout.tsx');
  const bar = cubanDark.bg.paper;
  const inactive = /tabBarInactiveTintColor: ([^,\n]+),/.exec(layout)![1]!.trim();
  const scale = /^colors\.neutral\[(\d+)\]$/.exec(inactive);

  it('keeps the bar on the brand navy, which the next test measures', () => {
    expect(layout).toMatch(/tabBarStyle:[\s\S]*?backgroundColor: cubanDark\.bg\.paper,/);
  });

  it('draws the inactive labels at 4.5:1 or more on the bar', () => {
    const fg = scale ? colors.neutral[Number(scale[1]) as keyof typeof colors.neutral] : inactive;
    expect(contrast(fg, bar), `${fg} on ${bar}`).toBeGreaterThanOrEqual(AA);
  });
});
