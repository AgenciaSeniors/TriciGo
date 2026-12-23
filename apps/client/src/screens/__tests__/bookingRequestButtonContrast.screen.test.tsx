// ============================================================
// The booking sheet's main button reads on the orange (TG-399).
//
// Seen on the emulator on 2026-12-23: with TG-399's dark ink on every other
// orange surface of the selecting screen, "Solicitar viaje Moto · 3,131 CUP"
// was still white on #FF4D00 (3.3:1), because BookingRequestButton set its own
// colour instead of using the shared primary Button.
// ============================================================

import { describe, expect, it } from 'vitest';
import { getByText, renderScreen } from '@tricigo/screen-test/dom';
import { colors } from '@tricigo/theme';
import { BookingRequestButton } from '@/components/BookingRequestButton';

type Rgb = [number, number, number];

function fromCss(css: string): Rgb {
  const parts = css.match(/\d+(\.\d+)?/g);
  if (!parts || parts.length < 3) throw new Error(`not an rgb() colour: "${css}"`);
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

function fromHex(hex: string): Rgb {
  return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
}

function luminance([r, g, b]: Rgb): number {
  const channel = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe('booking request button on the orange (TG-399)', () => {
  it('sits on primary-500 at rest', async () => {
    const { container } = await renderScreen(() => (
      <BookingRequestButton label="Solicitar viaje Moto" price="3,131 CUP" onPress={() => {}} />
    ));
    const button = container.querySelector('[data-testid="booking-request-button"]');
    expect(button).not.toBeNull();
    expect(fromCss(getComputedStyle(button!).backgroundColor)).toEqual(fromHex(colors.primary[500]));
  });

  it('writes the label and the price at 4.5:1 or more, at rest and pressed', async () => {
    await renderScreen(() => (
      <BookingRequestButton label="Solicitar viaje Moto" price="3,131 CUP" onPress={() => {}} />
    ));
    for (const text of ['Solicitar viaje Moto', '3,131 CUP']) {
      const ink = fromCss(getComputedStyle(getByText(text)).color);
      for (const fill of [colors.primary[500], colors.primary[600]]) {
        expect(contrast(ink, fromHex(fill)), `${text} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
