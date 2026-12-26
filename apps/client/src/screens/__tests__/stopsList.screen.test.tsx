// The list of stops in the rider's language (#1435 review R1-02): its texts were
// written in Spanish in the component, and stayed so in English and Portuguese.

import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement, Fragment } from 'react';
import { i18n } from '@tricigo/i18n';
import { StopMarker, StopsList } from '@tricigo/ui';
import { getByText, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { contrast, over, sameColour } from './colour';

const AT = '2026-12-10T18:00:00Z';
const ES_LABELS = ['PARADA 1 · YA PASÓ', 'PARADA 2 · YA LLEGÓ', 'PRÓXIMA PARADA', 'PARADA 4'];
const STOPS = [
  { id: 'a', sort_order: 1, address: 'A', arrived_at: AT, departed_at: AT },
  { id: 'b', sort_order: 2, address: 'B', arrived_at: AT, departed_at: null },
  { id: 'c', sort_order: 3, address: 'C', arrived_at: null, departed_at: null },
  { id: 'd', sort_order: 4, address: 'D', arrived_at: null, departed_at: null },
];

afterEach(async () => {
  await act(async () => { await i18n.changeLanguage('es'); });
});

describe('the list of stops', () => {
  it.each(['light', 'dark'] as const)('keeps stop labels and addresses legible in %s mode (TG-343)', async (mode) => {
    await act(async () => { await i18n.changeLanguage('es'); });
    await renderScreen(() => createElement(StopsList, { stops: STOPS, mode }));
    const surface = mode === 'dark' ? cubanDark.bg.elev1 : cubanLight.bg.elev1;
    for (const value of [...ES_LABELS, ...STOPS.map((stop) => stop.address)]) {
      const text = getByText(value);
      const row = text.parentElement!.parentElement!;
      const bg = getComputedStyle(row).backgroundColor;
      expect(sameColour(bg, surface), value).toBe(true);
      const ink = over(getComputedStyle(text).color, bg);
      expect.soft(contrast(ink, bg), value).toBeGreaterThanOrEqual(4.5);
    }
  });

  it.each([
    ['es', ES_LABELS, 'Eliminar parada 3'],
    ['en', ['STOP 1 · DONE', 'STOP 2 · ARRIVED', 'NEXT STOP', 'STOP 4'], 'Remove stop 3'],
    ['pt', ['PARADA 1 · JÁ PASSOU', 'PARADA 2 · JÁ CHEGOU', 'PRÓXIMA PARADA', 'PARADA 4'], 'Remover parada 3'],
  ])('in %s', async (language, labels, remove) => {
    await act(async () => { await i18n.changeLanguage(language); });
    await renderScreen(() => createElement(StopsList, { stops: STOPS, onRemove: () => {} }));
    let from = 0;
    for (const label of labels) {
      const at = screenText().indexOf(label, from);
      expect(at, label).toBeGreaterThanOrEqual(0);
      from = at + label.length;
    }
    expect(document.querySelector(`[aria-label="${remove}"]`)).not.toBeNull();
  });
});

describe.each(['light', 'dark'] as const)('numbered stops in %s mode (TG-8)', (mode) => {
  it.each([28, 32, 36])('keeps the numbers legible on the %i px orange disc', async (size) => {
    await renderScreen(() => createElement(Fragment, null,
      createElement(StopMarker, { mode, size, index: 1, status: 'current' }),
      createElement(StopMarker, { mode, size, index: 2, status: 'pending' }),
    ));
    for (const number of ['1', '2']) {
      const text = getByText(number);
      const disc = getComputedStyle(text.parentElement!).backgroundColor;
      expect(sameColour(disc, colors.brand.orange)).toBe(true);
      const ink = over(getComputedStyle(text).color, disc);
      expect.soft(contrast(ink, disc), number).toBeGreaterThanOrEqual(4.5);
    }
  });
});
