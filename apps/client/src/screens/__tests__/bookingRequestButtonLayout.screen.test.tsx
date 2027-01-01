// jsdom checks the layout contract, not the Android font measurements. The same
// booking button lays out immediate and scheduled requests, in all three languages.
import { Dimensions, View } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, renderScreen } from '@tricigo/screen-test/dom';
import { BookingRequestButton } from '@/components/BookingRequestButton';
import { themeStore } from '@/stores/theme.store';

describe.each(['es', 'en', 'pt'])('scheduled booking button in %s (TG-90)', (lng) => {
  const initialTheme = themeStore.getState().mode;
  afterEach(() => {
    vi.restoreAllMocks();
    themeStore.getState().setMode(initialTheme);
  });

  describe.each(['light', 'dark'] as const)('in %s', (theme) => {
    it.each([
      [320, 1, true],
      [320, 2, true],
      [360, 2, true],
      [360, 1.15, true],
      [360, 1, false],
      [412, 1.1, false],
    ] as const)('keeps action and approximate price at width %s, font scale %s', async (width, fontScale, stacked) => {
      vi.spyOn(Dimensions, 'get').mockReturnValue({ width, height: 800, scale: 2, fontScale });
      themeStore.getState().setMode(theme);
      const label = `${i18n.t('schedule.confirm', { ns: 'common', lng })} ${i18n.t('service_type.moto_standard', { ns: 'rider', lng })}`;
      const price = i18n.t('schedule.approx_price', { ns: 'common', lng, price: '2,688 CUP' });
      const { container } = await renderScreen(() => (
        <View style={{ width: width - 40 }}>
          <BookingRequestButton label={label} price={price} onPress={() => undefined} />
        </View>
      ));
      expect(getButton(`${label} · ${price}`)).toBeTruthy();
      const box = container.querySelector<HTMLElement>('[data-testid="booking-request-button"]')!;
      const action = container.querySelector<HTMLElement>('[data-testid="booking-request-label"]')!;
      const amount = container.querySelector<HTMLElement>('[data-testid="booking-request-price"]')!;
      expect(action.textContent).toBe(label);
      expect(amount.textContent).toBe(price);
      expect(getComputedStyle(box).flexDirection).toBe(stacked ? 'column' : 'row');
      if (stacked) {
        for (const line of [action, amount]) {
          const style = getComputedStyle(line);
          expect(style.maxWidth).toBe('100%');
          expect(style.whiteSpace).not.toBe('nowrap');
          expect(style.textOverflow).not.toBe('ellipsis');
        }
        // A minimum height, not a fixed one: the two rows grow with the person's text size.
        expect(box.style.height).toBe('');
        expect(parseFloat(box.style.paddingTop)).toBeGreaterThan(0);
      }
    });
  });
});
