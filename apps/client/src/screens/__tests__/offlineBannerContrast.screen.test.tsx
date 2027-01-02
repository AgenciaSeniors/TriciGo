import { afterEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { OfflineBanner } from '@/components/OfflineBanner';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast, over, parseColour, sameColour } from './colour';

const fixture = vi.hoisted(() => ({ syncing: false }));
vi.mock('@tricigo/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tricigo/api')>()),
  getOnlineStatus: () => fixture.syncing,
  onQueueChange: (listener: (rows: unknown[], status: unknown) => void) => {
    if (fixture.syncing) {
      listener(
        [{ id: 'sample', action: 'review.submit', timestamp: Date.now() - 300_000, retries: 1 }],
        { isProcessing: true, currentAction: 'review.submit', currentIndex: 1, total: 2 },
      );
    }
    return () => {};
  },
}));

const initialMode = themeStore.getState().mode;
afterEach(() => {
  setThemeMode(initialMode);
  fixture.syncing = false;
});

function noticeStyles() {
  const inset = document.querySelector('[aria-live="polite"]')!;
  return { inset: getComputedStyle(inset), banner: getComputedStyle(inset.firstElementChild!) };
}

function checkCaption(label: string | RegExp, bg: string) {
  const style = getComputedStyle(getByText(label));
  expect(Number(style.opacity || 1)).toBe(1);
  expect(contrast(over(style.color, bg), bg)).toBeGreaterThanOrEqual(4.5);
}

describe.each(['light', 'dark'] as const)('rider connection colors in %s', (mode) => {
  it('uses the arrival notice treatment below theme-aware status bar space', async () => {
    setThemeMode(mode);
    await renderScreen(OfflineBanner);
    const { inset, banner } = noticeStyles();
    const paper = (mode === 'dark' ? cubanDark : cubanLight).bg.paper;
    expect(sameColour(inset.backgroundColor, paper)).toBe(true);
    expect(sameColour(banner.backgroundColor, colors.brand.black)).toBe(true);
    expect(sameColour(banner.borderLeftColor, colors.brand.orange)).toBe(true);
    expect(banner.borderLeftWidth).toBe('4px');
    checkCaption(/Sin conexión/, banner.backgroundColor);
  });

  it('keeps sync progress, elapsed time and retries distinct', async () => {
    fixture.syncing = true;
    setThemeMode(mode);
    await renderScreen(OfflineBanner);
    await press(getButton(/Sincronizando 1\/2/));
    const progress = document.querySelector('[role="progressbar"]')!;
    expect(getComputedStyle(progress).width).toBe('50%');
    expect.soft(progress.getAttribute('aria-valuemin')).toBe('0');
    expect.soft(progress.getAttribute('aria-valuemax')).toBe('100');
    expect.soft(progress.getAttribute('aria-valuenow')).toBe('50');
    const track = getComputedStyle(progress.parentElement!).backgroundColor;
    const fill = getComputedStyle(progress).backgroundColor;
    expect(parseColour(track)[3]).toBe(1);
    expect(sameColour(fill, colors.brand.orange)).toBe(true);
    expect(contrast(over(fill, track), track)).toBeGreaterThanOrEqual(3);
    const bg = noticeStyles().banner.backgroundColor;
    for (const label of [/Sincronizando 1\/2/, 'Enviar reseña', 'hace 5 min · 1 de 3 intentos']) {
      checkCaption(label, bg);
    }
  });
});
