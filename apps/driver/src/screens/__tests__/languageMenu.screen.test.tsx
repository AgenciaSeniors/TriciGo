// ============================================================
// The language menu of the home, the login and the sign-up (TG-8).
//
// It was drawn outside the box of its 44-point parent: Android cuts there what TalkBack gets
// (the box of "English" began at 325 and ended at 232). And its options said a name and
// nothing else: not what they are, nor which one is chosen.
// ============================================================

import { act, type ComponentProps } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { phoneSchemeStore } from '@/stores/theme.store';
import { cubanDark, midnightEmberScreen } from '@tricigo/theme';
import { painted, textElement } from './renderedContrast';
import { LanguageSwitcher } from '@/components/LanguageSwitcher';

vi.mock('@expo/vector-icons', async () => {
  const { createElement } = await import('react');
  return {
    Ionicons: ({ name, color }: { name: string; color: string }) =>
      createElement('span', { 'data-icon': name, style: { color } }, '•'),
  };
});

const D = { ns: 'driver' };
const NAMES = ['es', 'en', 'pt'].map((code) => tr(`onboarding.lang_${code}`, D));
type Variant = ComponentProps<typeof LanguageSwitcher>['variant'];

const options = () => [...document.querySelectorAll<HTMLElement>('[role="radio"]')];
const option = (name: string) => options().find((element) => element.getAttribute('aria-label') === name)!;
const trigger = () => getButton(new RegExp(`^${tr('onboarding.language', D)}, `));

/** A modal of react-native-web is open or gone when its CSS animation ends, and jsdom runs none. */
const animationEnds = () => act(async () => {
  for (const content of document.querySelectorAll('[aria-modal="true"]')) {
    for (let element = content.parentElement; element && element !== document.body; element = element.parentElement) {
      for (const type of ['animationend', 'webkitAnimationEnd']) element.dispatchEvent(new Event(type, { bubbles: true }));
    }
  }
});

async function open(variant: Variant = 'round') {
  await renderScreen(LanguageSwitcher, { variant });
  expect(screenText()).not.toContain('English');
  await press(trigger());
  await animationEnds();
  NAMES.forEach((name) => getByText(name));
}

async function closes() {
  await animationEnds();
  expect(document.querySelector('[aria-modal="true"]')).toBeNull();
  expect(screenText()).not.toMatch(/English|Português/);
}

afterEach(async () => {
  await act(async () => {
    phoneSchemeStore.setState({ scheme: 'light' });
    await i18n.changeLanguage('es');
  });
});

describe('the language menu', () => {
  it.each(['round', 'pill', 'compact'] as const)('says what its options are and which one is chosen (%s)', async (variant) => {
    await open(variant);
    expect(options().map((element) => element.getAttribute('aria-label'))).toEqual(NAMES);
    expect(options().map((element) => element.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false']);
    const group = document.querySelector('[role="radiogroup"]');
    expect(group?.getAttribute('aria-label')).toBe(tr('onboarding.language', D));
    for (const element of options()) expect(group!.contains(element)).toBe(true);
  });

  // Android gives TalkBack the part of a view that is inside its parents.
  it.each(['round', 'pill', 'compact'] as const)('is not inside its button, nor out of the box of a parent (%s)', async (variant) => {
    await open(variant);
    for (const element of NAMES.map((name) => getByText(name))) {
      expect(trigger().parentElement!.contains(element)).toBe(false);
      const modal = element.closest('[aria-modal="true"]')!;
      expect(modal, 'a window of its own').not.toBeNull();
      for (let box: Element = element; box !== modal; box = box.parentElement!) {
        expect(getComputedStyle(box).position, box.className).not.toBe('absolute');
      }
    }
  });

  it.each(['round', 'pill', 'compact'] as const)('follows the phone without resetting the open menu (%s)', async (variant) => {
    phoneSchemeStore.setState({ scheme: 'dark' });
    await open(variant);
    const panel = document.querySelector('[data-testid="bottom-sheet-panel"]')!;
    for (const scheme of ['dark', 'light', 'dark'] as const) {
      await act(async () => { phoneSchemeStore.setState({ scheme }); });
      expect(document.querySelector('[data-testid="bottom-sheet-panel"]')).toBe(panel);
      const surface = scheme === 'dark' ? cubanDark.bg.paper : midnightEmberScreen.bg.surface;
      for (const name of [tr('onboarding.language', D), ...NAMES]) {
        const result = painted(getByText(name), midnightEmberScreen.bg.surface);
        expect(result.background).toBe(surface.toLowerCase());
        expect(result.ratio).toBeGreaterThanOrEqual(4.5);
      }
      expect(option(NAMES[0]!).getAttribute('aria-checked')).toBe('true');
    }
  });

  it.each(['light', 'dark'] as const)('marks the chosen option with a check that can be seen (%s)', async (scheme) => {
    phoneSchemeStore.setState({ scheme });
    await open();
    const marks = document.querySelectorAll('[role="radio"] [data-icon="checkmark"]');
    expect(marks).toHaveLength(1);
    expect(option(NAMES[0]!).contains(marks[0]!)).toBe(true);
    const result = painted(marks[0]!, midnightEmberScreen.bg.surface);
    expect(result.background).toBe((scheme === 'dark' ? cubanDark.bg.paper : midnightEmberScreen.bg.surface).toLowerCase());
    expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(3);
  });

  it.each(['round', 'pill', 'compact'] as const)('has a button whose language can be read, over a light map too (%s)', async (variant) => {
    await renderScreen(LanguageSwitcher, { variant });
    const language = textElement('ES');
    expect(trigger().contains(language)).toBe(true);
    const result = painted(language, '#FFFFFF');
    expect(result.ratio, JSON.stringify(result)).toBeGreaterThanOrEqual(4.5);
  });

  it('has options of 44 points or more', async () => {
    await open();
    expect(options()).toHaveLength(3);
    for (const element of options()) expect(parseFloat(getComputedStyle(element).minHeight)).toBeGreaterThanOrEqual(44);
  });

  it('changes the language, keeps it for the next time and closes', async () => {
    await open();
    await press(option('English'));
    expect(i18n.language).toBe('en');
    expect(await AsyncStorage.getItem('tricigo_language')).toBe('en');
    await closes();
    await press(getButton('Language, EN'));
    expect(option('English').getAttribute('aria-checked')).toBe('true');
    expect(option('Español').getAttribute('aria-checked')).toBe('false');
  });

  it('closes when the driver taps outside, with the same language', async () => {
    await open();
    await press(getButton(tr('close')));
    await closes();
    expect(i18n.language).toBe('es');
    expect(screenText()).not.toContain('English');
  });

  it('closes with Back', async () => {
    await open();
    // What react-native-web takes as the Back of the phone.
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true })); });
    await closes();
    expect(i18n.language).toBe('es');
  });
});
