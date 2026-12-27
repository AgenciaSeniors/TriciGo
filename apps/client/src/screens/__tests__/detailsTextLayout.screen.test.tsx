import type { ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import { getButton, getByText, press, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import type { FareBreakdown } from '@tricigo/utils';
import { FareLines } from '@/components/FareLines';
import { OpenedGift } from '@/components/OpenedGift';
import { TripActionBar } from '@/components/TripActionBar';
import { setThemeMode } from '@/stores/theme.store';

// react-native-web drops maxFontSizeMultiplier: what each text was given is read here.
const labelScales = vi.hoisted(() => [] as Array<{ words: unknown; max: unknown }>);
vi.mock('@tricigo/ui/Text', async (importOriginal) => {
  const { Text } = await importOriginal<typeof import('@tricigo/ui/Text')>();
  return {
    Text: (props: ComponentProps<typeof Text>) => {
      labelScales.push({ words: props.children, max: props.maxFontSizeMultiplier });
      return <Text {...props} />;
    },
  };
});

afterEach(() => { vi.restoreAllMocks(); setThemeMode('light'); labelScales.length = 0; });

function phone(scale: number) {
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: scale === 1 ? 360 : 320, height: 640, fontScale: scale, scale: 2 });
}

const fare: FareBreakdown = {
  kind: 'estimated', totalCup: 2700,
  lines: [{ key: 'trip', cup: 2600 }, { key: 'stops', cup: 100 }],
  reasons: { band: null, weather: null, zone: null, minimum: false },
};

for (const theme of ['light', 'dark'] as const) {
  it.each([1, 2])(`${theme}: breakdown labels keep whole-word room at scale %s`, async scale => {
    phone(scale);
    setThemeMode(theme);
    await renderScreen(() => <FareLines fare={fare} />);
    for (const key of ['trip', 'stops']) {
      const row = document.querySelector<HTMLElement>(`[data-testid="fare-line-${key}"]`)!;
      const label = row.firstElementChild as HTMLElement;
      if (scale === 2) {
        expect(row.style.flexWrap).toBe('wrap');
        expect(parseFloat(label.style.minWidth)).toBeGreaterThanOrEqual(160);
        expect((row.lastElementChild as HTMLElement).style.flexShrink).toBe('0');
      } else {
        expect(row.style.flexWrap).not.toBe('wrap');
        expect(label.style.minWidth).toBe('');
      }
    }
    expect(document.querySelector('[data-testid="fare-line-trip"]')!.textContent).toContain('2,600 CUP');
    expect(document.querySelector('[data-testid="fare-line-stops"]')!.textContent).toContain('+100 CUP');
  });

  it.each([1, 2])(`${theme}: Safety moves as a whole action at scale %s`, async scale => {
    phone(scale);
    setThemeMode(theme);
    const safety = vi.fn();
    await renderScreen(() => <TripActionBar unreadCount={0} callEnabled onChat={() => {}} onCall={() => {}} onSafety={safety} />);
    const button = getButton(tr('ride.safety_button', { ns: 'rider' }));
    // One row: a third each, and the word grows to 140 %, which is what fits there (Android, 320).
    expect(button.parentElement!.style.flexWrap).not.toBe('wrap');
    expect(button.style.minWidth).toBe('');
    expect(labelScales.at(-1)).toEqual({ words: tr('ride.toolbar_safety', { ns: 'rider' }), max: 1.4 });
    await press(button);
    expect(safety).toHaveBeenCalledTimes(1);
  });

  it.each([1, 2])(`${theme}: the failed gift notice keeps room before Retry at scale %s`, async scale => {
    phone(scale);
    setThemeMode(theme);
    await renderScreen(() => <OpenedGift accountId={null} lookup={{ gift: null, failed: true, looking: false, retry: () => {} }} />);
    const message = getByText(tr('wallet.gift_opened_failed')).parentElement!;
    if (scale === 2) {
      expect(parseFloat(message.style.minWidth)).toBeGreaterThanOrEqual(160);
      expect(message.parentElement!.style.flexWrap).toBe('wrap');
    } else expect(message.style.minWidth).toBe('');
    expect(message.nextElementSibling).toBe(getButton(tr('retry')));
  });
}
