import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getField, press, queryAllButtons, renderScreen, typeInto } from '@tricigo/screen-test/dom';
import type { GuestRideContact } from '@tricigo/utils';
import { GuestRideForm } from '@/components/GuestRideForm';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast, over } from './colour';

// React Native Web drops the native selected state. Expose it to the test
// while rendering the real controls, including their styles and handlers.
vi.mock('react-native', async original => {
  const rn = await original<typeof import('react-native')>();
  return {
    ...rn,
    Pressable: (props: import('react-native').PressableProps) => {
      const dataSet = { nativeSelected: String(props.accessibilityState?.selected) };
      return <rn.Pressable {...props} {...{ dataSet }} />;
    },
  };
});

const label = (key: string) => String(i18n.t('guest_ride.' + key, { ns: 'rider' }));
const initialMode = themeStore.getState().mode;
afterEach(() => setThemeMode(initialMode));

function Form({ required = false }: { required?: boolean }) {
  const [guest, setGuest] = useState<GuestRideContact | null>(required ? { name: '', phone: '' } : null);
  return <GuestRideForm value={guest} onChange={setGuest} required={required} />;
}

function checkChoice(selected: 'self' | 'guest', required = false) {
  const active = getButton(label(selected));
  expect(active.dataset.nativeSelected).toBe('true');
  const style = getComputedStyle(active);
  const width = Number.parseFloat(style.borderTopWidth);
  const otherKey = selected === 'guest' ? 'self' : 'guest';
  if (required) {
    expect(queryAllButtons(label(otherKey))).toHaveLength(0);
    expect(width).toBeGreaterThan(1);
  } else {
    const inactive = getButton(label(otherKey));
    expect(inactive.dataset.nativeSelected).toBe('false');
    const normal = getComputedStyle(inactive);
    const normalWidth = Number.parseFloat(normal.borderTopWidth);
    expect(width).toBeGreaterThan(normalWidth);
    expect(width + Number.parseFloat(style.paddingTop))
      .toBe(normalWidth + Number.parseFloat(normal.paddingTop));
    expect(width + Number.parseFloat(style.paddingLeft))
      .toBe(normalWidth + Number.parseFloat(normal.paddingLeft));
  }
  const bg = style.backgroundColor;
  expect(contrast(over(style.borderTopColor, bg), bg)).toBeGreaterThanOrEqual(3);
}

describe.each(['light', 'dark'] as const)('guest choice cue in %s mode', mode => {
  it.each(['es', 'en', 'pt'])('distinguishes both choices without relying on color in %s', async language => {
    setThemeMode(mode);
    await i18n.changeLanguage(language);
    await renderScreen(Form);
    checkChoice('self');
    await press(getButton(label('guest')));
    checkChoice('guest');
    await typeInto(getField(label('name')), 'Test');
    await press(getButton(label('guest')));
    expect(getField(label('name')).value).toBe('Test');
    checkChoice('guest');
    await press(getButton(label('self')));
    checkChoice('self');
  });

  it('marks the only available choice for a required guest', async () => {
    setThemeMode(mode);
    await renderScreen(Form, { required: true });
    checkChoice('guest', true);
  });
});
