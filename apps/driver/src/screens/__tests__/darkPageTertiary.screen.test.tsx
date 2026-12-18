// ============================================================
// Driver dark pages with <Text color="tertiary"> (TG-100). NativeWind follows the
// phone, so in light mode that class is the light grey #666666, about 3:1 on these
// dark pages. The recharge screen and the excess-distance sheet pin the grey they
// had before TG-100, and the recharge button keeps the dark disabled colours.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { buttonDisabledColors } from '@tricigo/ui/Button';
import { colors } from '@tricigo/theme';
import { getButton, isDisabled, renderScreen } from '@tricigo/screen-test/dom';
import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';
import { ExcessDistanceSheet } from '@/components/ExcessDistanceSheet';

// The card checkout opens a WebView; these tests never pay.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const dark = buttonDisabledColors.dark;

function rgb(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
}

/** The colour the screen draws a piece of text in. */
function textColour(text: string): string {
  const el = [...document.querySelectorAll<HTMLElement>('*')].find((e) => e.textContent === text && !e.children.length);
  if (!el) throw new Error(`no text "${text}" on screen`);
  return getComputedStyle(el).color;
}

beforeEach(() => {
  useAuthStore.getState().setUser({ id: 'user-1', full_name: 'Ana Pérez' } as never);
});

describe('dark driver pages keep their tertiary grey readable in light mode', () => {
  it('recharge: the hint keeps #A3A3A3 and the disabled Pay button stays dark', async () => {
    await renderScreen(RechargeScreen);

    // Copy is a defaultValue with no locale key.
    expect(textColour('Pagas de forma segura sin salir de la app.')).toBe(rgb(colors.neutral[400]));

    const title = 'Pagar con tarjeta';
    const pay = getButton(title);
    expect(isDisabled(pay)).toBe(true); // no amount chosen yet
    expect(getComputedStyle(pay).backgroundColor).toBe(rgb(dark.fill));
    expect(textColour(title)).toBe(rgb(dark.label));
  });

  it('excess-distance sheet: the explanation and the skip link keep #A3A3A3, Submit stays dark', async () => {
    await renderScreen(() =>
      createElement(ExcessDistanceSheet, {
        rideId: 'ride-1',
        excessMeters: 2400,
        chargeableM: 5000,
        actualM: 7400,
        onComplete: () => {},
      }),
    );

    expect(textColour('Para que podamos cubrirte la próxima vez, cuéntanos qué pasó.')).toBe(rgb(colors.neutral[400]));
    expect(textColour('Saltar por ahora')).toBe(rgb(colors.neutral[400]));

    // Submit stays off until a reason is picked: the dark disabled colours, not a light pill.
    const submit = getButton('Enviar');
    expect(isDisabled(submit)).toBe(true);
    expect(getComputedStyle(submit).backgroundColor).toBe(rgb(dark.fill));
    expect(textColour('Enviar')).toBe(rgb(dark.label));
  });
});
