// TG-100: a grey made with opacity is a grey too. `color="primary" className="opacity-40"` was 2.6:1 on white
// in 39 texts of the driver's app, and the guards of this folder read colours, so none of them saw it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { colors, cubanDark, cubanLight, midnightEmber } from '@tricigo/theme';
import { blend, contrast } from '../../../client/src/__tests__/contrast';

const ROOT = join(__dirname, '..', '..', '..', '..');
const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
  return path.endsWith('.tsx') ? [path] : [];
});

it('no text of the apps is faded below 60 %', () => {
  const faded = ['apps/client/app', 'apps/client/src', 'apps/driver/app', 'apps/driver/src', 'packages/ui/src']
    .flatMap((dir) => files(join(ROOT, dir)))
    .flatMap((path) => [...readFileSync(path, 'utf8').matchAll(/<(?:RN)?Text\b[^>]*?\bopacity-(\d+)/g)]
      .filter((m) => Number(m[1]) < 60)
      .map((m) => `${relative(ROOT, path)}: opacity-${m[1]}`));
  expect(faded).toEqual([]);
});

describe('the words of a state', () => {
  const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
  it.each(['apps/driver/app/(tabs)/trips.tsx', 'apps/client/app/(tabs)/rides.tsx'])('are read on their own tint in %s', (path) => {
    const rows = [...read(path).matchAll(/(completed|canceled|disputed): \{ tint: '(#\w{6})', text: '(#\w{6})', textDark: '(#\w{6})' \}/g)];
    expect(rows).toHaveLength(3);
    for (const [, state, tint, text, textDark] of rows) {
      const on = (card: string) => blend(tint!, 0x22 / 255, card);
      expect(contrast(text!, on(cubanLight.bg.elev1)), `${state}, light`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(textDark!, on(cubanDark.bg.elev1)), `${state}, dark`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('the trip count of the earnings and the warnings of «Mi desempeño» are not amber on white', () => {
    expect(read('apps/driver/app/(tabs)/earnings.tsx')).not.toMatch(/ color: palette\.accent\.warm,/);
    expect(contrast(cubanLight.accent.warmText, cubanLight.bg.elev1)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cubanDark.accent.warmText, cubanDark.bg.elev1)).toBeGreaterThanOrEqual(4.5);
    expect(read('apps/driver/app/profile/performance.tsx')).not.toMatch(/Title, \{ color: midnightEmber/);
    for (const [ink, card] of [
      [colors.warning.dark, '#FFFFFF'], [colors.warning.dark, colors.neutral[100]], [colors.info.dark, '#FFFFFF'],
      [midnightEmber.state.warning, cubanDark.bg.elev1], [colors.info.light, cubanDark.bg.elev1],
    ] as const) expect(contrast(ink, card), `${ink} on ${card}`).toBeGreaterThanOrEqual(4.5);
  });
});
