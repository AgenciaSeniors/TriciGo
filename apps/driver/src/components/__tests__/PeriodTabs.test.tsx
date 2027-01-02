import React, { useState } from 'react';
import { expect, it } from 'vitest';
import { getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { midnightEmber } from '@tricigo/theme';
import { contrast, toHex } from '../../../../client/src/__tests__/contrast';
import { PeriodTabs, type Period } from '../earnings/PeriodTabs';

function Selector() {
  const [period, setPeriod] = useState<Period>('day');
  return <PeriodTabs period={period} onChange={setPeriod} />;
}

it('keeps the active and inactive earnings periods readable as the selection changes', async () => {
  await renderScreen(Selector);

  function checkLabels(selected: string) {
    for (const name of ['Hoy', 'Semana', 'Mes']) {
      const label = getByText(name);
      const tab = label.closest<HTMLElement>('[role="tab"]')!;
      const surface = toHex(tab.style.backgroundColor);
      const ink = toHex(label.style.color);
      const expected = name === selected ? midnightEmber.accent[500] : midnightEmber.screen.bg.sunken;
      expect(surface).toBe(expected.toLowerCase());
      expect(contrast(ink, surface), `${name}: ${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  }

  checkLabels('Hoy');
  for (const name of ['Semana', 'Mes', 'Hoy']) {
    await press(getByText(name));
    checkLabels(name);
  }
});
