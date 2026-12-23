// ============================================================
// TG-109: the names of the figures ("Cobras en efectivo", "Comisión", "Te
// quedan") on the blue cards were in the faintest gray of the dark theme:
// 3.9:1 on the offer card, and small text needs 4.5:1. The offer, the trip
// panel, "¿Terminaste el viaje?" and the close all draw them with
// DriverPaymentLine, so its texts are measured on every dark background, and
// on white for the trip history.
// ============================================================

import { describe, expect, it } from 'vitest';
import { midnightEmber } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { DriverPaymentLine } from '@/components/trip/DriverPaymentLine';
import type { DriverPaymentInput } from '@/utils/driverPayment';
import { contrast, parseColor } from './support/nativewindColors';

const RIDE = {
  status: 'arrived_at_destination',
  payment_method: 'cash',
  estimated_fare_cup: 2600,
  discount_amount_cup: 650,
  promo_code_id: 'promo-1',
  tip_amount: 0,
  wait_time_charge_cup: 0,
} as unknown as DriverPaymentInput;

const BACKGROUNDS = {
  dark: Object.values(midnightEmber.map.bg).filter((c) => parseColor(c)?.a === 1),
  light: ['#FFFFFF', midnightEmber.screen.bg.canvas],
} as const;

/** Every text the line draws, with its color. */
function drawn(root: HTMLElement): { text: string; color: string }[] {
  return [...root.querySelectorAll<HTMLElement>('*')]
    .filter((el) => el.childElementCount === 0 && el.textContent?.trim())
    .map((el) => ({ text: el.textContent!.trim(), color: getComputedStyle(el).color }));
}

describe('the texts of the money line can be read', () => {
  for (const tone of ['dark', 'light'] as const) {
    for (const part of ['all', 'pinned', 'pinned-min', 'notes'] as const) {
      it(`${tone}, ${part}`, async () => {
        await renderScreen(() => (
          <DriverPaymentLine ride={RIDE} commissionRate={0.15} lead="auto" notes tone={tone} part={part} testID="line" />
        ));
        const line = document.querySelector<HTMLElement>('[data-testid="line"]')!;
        const texts = drawn(line);
        expect(texts.length).toBeGreaterThan(0);
        expect(BACKGROUNDS[tone].length).toBeGreaterThan(1);
        for (const { text, color } of texts) {
          for (const bg of BACKGROUNDS[tone]) {
            expect(contrast(parseColor(color)!, parseColor(bg)!), `"${text}" ${color} on ${bg}`).toBeGreaterThanOrEqual(4.5);
          }
        }
      });
    }
  }
});
