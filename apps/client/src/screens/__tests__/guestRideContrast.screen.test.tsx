import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import type { GuestRideContact } from '@tricigo/utils';
import { GuestRideForm } from '@/components/GuestRideForm';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast, over, sameColour } from './colour';

const label = (key: string) => String(i18n.t('guest_ride.' + key, { ns: 'rider' }));
const initialMode = themeStore.getState().mode;
afterEach(() => setThemeMode(initialMode));

function Form({ required = false }: { required?: boolean }) {
  const [guest, setGuest] = useState<GuestRideContact | null>(required ? { name: '', phone: '' } : null);
  return <GuestRideForm value={guest} onChange={setGuest} required={required} />;
}

describe.each(['light', 'dark'] as const)('guest booking contrast in %s mode', mode => {
  it('keeps a readable orange selection when switching to a guest and back', async () => {
    setThemeMode(mode);
    await renderScreen(Form);
    for (const [step, key] of ['self', 'guest', 'self'].entries()) {
      const option = getButton(label(key));
      if (step > 0) await press(option);
      expect(screenText().includes(label('payer'))).toBe(key === 'guest');
      const bg = getComputedStyle(option).backgroundColor;
      const ink = getComputedStyle(getByText(label(key))).color;
      // NativeWind classes are not applied in jsdom. An inherited default
      // could pass on white while losing the orange selection cue.
      expect(contrast(over(ink, bg), bg)).toBeGreaterThanOrEqual(4.5);
      expect(sameColour(ink, mode === 'light' ? colors.link.onLight : colors.brand.orange)).toBe(true);
      const other = getByText(label(key === 'self' ? 'guest' : 'self'));
      expect(sameColour(ink, getComputedStyle(other).color)).toBe(false);
    }
  });

  it.each([false, true])('keeps empty and filled fields legible with required=%s', async required => {
    setThemeMode(mode);
    await renderScreen(Form, { required });
    if (!required) await press(getButton(label('guest')));
    for (const key of ['name', 'phone']) {
      const field = getField(label(key));
      const bg = getComputedStyle(field).backgroundColor;
      const entry = key === 'name' ? 'Test' : '50000100';
      for (const text of ['', entry]) {
        await typeInto(field, text);
        expect(field.value).toBe(text);
        // The name is text above the field: as a placeholder, large text cut it
        // and it was gone once the rider typed.
        const { paper, elev1 } = (mode === 'light' ? cubanLight : cubanDark).bg;
        for (const page of [paper, elev1]) {
          expect.soft(contrast(getComputedStyle(getByText(label(key))).color, page), key).toBeGreaterThanOrEqual(4.5);
        }
      }
      expect(contrast(over(getComputedStyle(field).color, bg), bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});
