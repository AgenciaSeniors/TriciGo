// The list of stops in the rider's language (#1435 review R1-02): its texts were
// written in Spanish in the component, and stayed so in English and Portuguese.

import { afterEach, describe, expect, it } from 'vitest';
import { act, createElement } from 'react';
import { i18n } from '@tricigo/i18n';
import { StopsList } from '@tricigo/ui';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';

const AT = '2026-12-10T18:00:00Z';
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
  it.each([
    ['es', ['PARADA 1 · YA PASÓ', 'PARADA 2 · YA LLEGÓ', 'PRÓXIMA PARADA', 'PARADA 4'], 'Eliminar parada 3'],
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
