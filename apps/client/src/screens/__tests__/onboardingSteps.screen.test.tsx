// ============================================================
// TG-440: the welcome tour, one step at a time. Quick taps do not skip a step
// or close the tour, Android's back button works, the four steps share one icon
// treatment (three were blue, green and purple) and a screen reader hears where
// it is.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { colors, cubanDark, cubanLight, fontFamily } from '@tricigo/theme';
import { getButton, getByText, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { OnboardingOverlay } from '@/components/OnboardingOverlay';
import { themeStore } from '@/stores/theme.store';
import { contrast, over, sameColour } from './colour';

const label = (key: string, options = {}) => tr(`onboarding.${key}`, { ns: 'rider', ...options });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  themeStore.getState().setMode('system');
});

/** Lets the step's animations and its guard finish. */
async function settle(ms = 1000) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
}

/** Two taps with a gap, as a finger gives them. */
async function tapTwice(gap: number) {
  await act(async () => { getButton(label('next')).click(); });
  await act(async () => { await vi.advanceTimersByTimeAsync(gap); });
  const button = document.querySelectorAll<HTMLElement>('[role="button"]');
  await act(async () => { button[button.length - 1]!.click(); });
  await settle();
}

async function goTo(step: number) {
  for (let i = 1; i < step; i++) {
    await press(getButton(label('next')));
    await settle();
  }
}

/**
 * react-native-web calls onRequestClose with Escape, as Android does with back,
 * once its opening animation ended. jsdom runs no CSS animation.
 */
async function modalShown() {
  await act(async () => {
    const content = document.querySelector('[aria-modal="true"]')!;
    for (let el = content.parentElement; el && el !== document.body; el = el.parentElement) {
      for (const type of ['animationend', 'webkitAnimationEnd']) el.dispatchEvent(new Event(type, { bubbles: true }));
    }
  });
}

async function back(wait = 1000) {
  await act(async () => {
    document.dispatchEvent(new KeyboardEvent('keyup', { key: 'Escape', bubbles: true }));
  });
  await settle(wait);
}

describe('the welcome tour, one step per tap', () => {
  it.each([60, 200, 380])('two taps %i ms apart move one step', async (gap) => {
    await renderScreen(() => <OnboardingOverlay onComplete={vi.fn()} />);
    await tapTwice(gap);
    expect(screenText()).toContain(label('slide2_title'));
  });

  it('two taps on the step before the last do not close the tour', async () => {
    const complete = vi.fn();
    await renderScreen(() => <OnboardingOverlay onComplete={complete} />);
    await goTo(3);
    expect(screenText()).toContain(label('slide3_title'));
    await tapTwice(200);
    expect(complete).not.toHaveBeenCalled();
    expect(screenText()).toContain(label('slide4_title'));
    await press(getButton(label('start')));
    expect(complete).toHaveBeenCalledTimes(1);
  });
});

describe('the back button in the tour', () => {
  it('goes back one step, and leaves from the first one', async () => {
    const complete = vi.fn();
    await renderScreen(() => <OnboardingOverlay onComplete={complete} />);
    await modalShown();
    await goTo(3);
    await back();
    expect(screenText()).toContain(label('slide2_title'));
    await back();
    expect(screenText()).toContain(label('slide1_title'));
    expect(complete).not.toHaveBeenCalled();
    await back();
    expect(complete).toHaveBeenCalledTimes(1);
  });

  it.each([60, 200, 380])('two presses %i ms apart go back one step and do not close the tour', async (gap) => {
    const complete = vi.fn();
    await renderScreen(() => <OnboardingOverlay onComplete={complete} />);
    await modalShown();
    await goTo(2);
    await back(gap);
    await back();
    expect(complete).not.toHaveBeenCalled();
    expect(screenText()).toContain(label('slide1_title'));
  });
});

describe.each(['light', 'dark'] as const)('the tour in %s', (mode) => {
  it('gives the four steps the same icon treatment', async () => {
    themeStore.getState().setMode(mode);
    await renderScreen(() => <OnboardingOverlay onComplete={vi.fn()} />);
    const circles: string[] = [];
    for (let step = 1; step <= 4; step++) {
      const circle = document.querySelector('[data-icon]')!.parentElement!;
      circles.push(getComputedStyle(circle).backgroundColor);
      if (step < 4) {
        await press(getButton(label('next')));
        await settle();
      }
    }
    expect(new Set(circles).size).toBe(1);
    expect(sameColour(circles[0]!, mode === 'dark' ? cubanDark.bg.elev2 : colors.primary[50])).toBe(true);
    expect(contrast(over(colors.brand.orange, circles[0]!), circles[0]!)).toBeGreaterThanOrEqual(3);
  });

  it('shows how many steps are left, in dots that stand out from the card', async () => {
    themeStore.getState().setMode(mode);
    await renderScreen(() => <OnboardingOverlay onComplete={vi.fn()} />);
    const palette = mode === 'dark' ? cubanDark : cubanLight;
    const dots = Array.from(document.querySelector('[aria-label="Paso 1 de 4"]')!.children);
    expect(dots).toHaveLength(4);
    for (const dot of dots) {
      expect(contrast(getComputedStyle(dot).backgroundColor, palette.bg.elev1)).toBeGreaterThanOrEqual(3);
    }
    // The palette's cool blue is for dividers; a pending step is a neutral.
    expect(sameColour(getComputedStyle(dots[1]!).backgroundColor, palette.ink.subtle)).toBe(true);
  });
});

describe.each([
  { lng: 'es', first: 'Paso 1 de 4', second: 'Paso 2 de 4' },
  { lng: 'en', first: 'Step 1 of 4', second: 'Step 2 of 4' },
  { lng: 'pt', first: 'Passo 1 de 4', second: 'Passo 2 de 4' },
])('the tour for a screen reader in $lng', ({ lng, first, second }) => {
  it('names the step, its title is a heading and the new text is announced', async () => {
    await i18n.changeLanguage(lng);
    await renderScreen(() => <OnboardingOverlay onComplete={vi.fn()} />);
    const dots = () => document.querySelector('[aria-label="' + first + '"], [aria-label="' + second + '"]');
    expect(dots()?.getAttribute('aria-label')).toBe(first);
    // Dots, not tabs: nothing in them can be tapped.
    expect(document.querySelector('[role="tablist"]')).toBeNull();
    const title = getByText(i18n.t('onboarding.slide1_title', { ns: 'rider' }));
    expect(title.closest('[role="heading"], h1, h2, h3')).not.toBeNull();
    // The titles of the screens are in the display font (TG-104), this one too.
    expect(getComputedStyle(title).fontFamily).toContain(fontFamily.display);
    expect(title.closest('[aria-live="polite"]')).not.toBeNull();
    await press(getButton(i18n.t('onboarding.next', { ns: 'rider' })));
    await settle();
    expect(dots()?.getAttribute('aria-label')).toBe(second);
  });
});

describe('«Omitir» (P37)', () => {
  it.each([['light', cubanLight], ['dark', cubanDark]] as const)('can be read on the card, in %s', async (mode, theme) => {
    themeStore.getState().setMode(mode);
    await renderScreen(() => <OnboardingOverlay onComplete={vi.fn()} />);
    const { color } = getComputedStyle(getByText(label('skip')));
    expect(contrast(color, theme.bg.elev1)).toBeGreaterThanOrEqual(4.5);
  });
});
