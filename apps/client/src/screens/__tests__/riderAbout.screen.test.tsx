import { afterEach, describe, expect, it } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { contentEndPadding, onlyVerticalScrollView, screenSafeAreaPadding } from '@tricigo/screen-test/layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { cubanDark, cubanLight } from '@tricigo/theme';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import AboutScreen from '../../../app/profile/about';
import { contrast, over, sameColour } from './colour';

const initialMode = themeStore.getState().mode;
afterEach(() => setThemeMode(initialMode));

describe.each(['light', 'dark'] as const)('rider About in %s mode', (mode) => {
  it.each([0, 34])('keeps one gutter and scrolls past a %i pt bottom inset', async (bottom) => {
    setThemeMode(mode);
    setSafeAreaInsets({ top: 47, bottom });
    await renderScreen(AboutScreen);

    const scroll = onlyVerticalScrollView();
    expect(screenSafeAreaPadding().bottom).toBe(0);
    expect(contentEndPadding(scroll)).toBe(bottom);
    const page = scroll.firstElementChild?.firstElementChild;
    if (!(page instanceof HTMLElement)) throw new Error('Missing About content');
    expect(page.contains(getByText(tr('profile.about_title')))).toBe(true);
    expect(page.contains(getByText(tr('profile.privacy_policy')))).toBe(true);
    const style = getComputedStyle(page);
    expect([style.paddingLeft, style.paddingRight, style.paddingTop]).toEqual(['20px', '20px', '14px']);
  });

  it('uses the brand face and the active ink for the app name', async () => {
    setThemeMode(mode);
    await renderScreen(AboutScreen);
    const name = getComputedStyle(getByText(tr('app_name')));
    expect(name.fontFamily).toContain('BricolageGrotesque_700Bold');
    expect(name.fontSize).toBe('24px');
    expect(sameColour(name.color, (mode === 'dark' ? cubanDark : cubanLight).ink.primary)).toBe(true);
  });

  it('gives its rows the brand icon box, and reads every text on what is behind it', async () => {
    setThemeMode(mode);
    await renderScreen(AboutScreen);
    const palette = mode === 'dark' ? cubanDark : cubanLight;
    const boxes = Array.from(
      document.querySelectorAll('[data-icon="Ionicons:document-text-outline"], [data-icon="Ionicons:shield-outline"]'),
      (icon) => getComputedStyle(icon.parentElement!).backgroundColor,
    );
    expect(boxes).toHaveLength(2);
    // One box for both (one was blue), the brand's orange tint.
    expect(new Set(boxes).size).toBe(1);
    expect(boxes[0]).toBe('rgba(255, 77, 0, 0.1)');

    const read = (text: string, on: string) => contrast(over(getComputedStyle(getByText(text)).color, on), on);
    expect(read(tr('app_name'), palette.bg.paper)).toBeGreaterThanOrEqual(3);
    expect(read(tr('profile.version', { version: '0.0.0' }), palette.bg.paper)).toBeGreaterThanOrEqual(4.5);
    expect(read(tr('profile.about_description'), palette.bg.elev1)).toBeGreaterThanOrEqual(4.5);
    expect(read(tr('profile.privacy_policy'), palette.bg.elev1)).toBeGreaterThanOrEqual(4.5);
  });

  it('says the name once to a screen reader: the logo above it is decoration', async () => {
    setThemeMode(mode);
    await renderScreen(AboutScreen);
    expect(document.querySelector('[aria-label*="TriciGo logo"]')).toBeNull();
  });
});
