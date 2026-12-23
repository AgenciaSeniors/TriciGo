// ============================================================
// TG-109: what TriciGo pays the driver for a rider's discount has one name.
// The trip detail called it "Subsidio de la promoción", Earnings "Aporte de
// TriciGo por descuentos", the receipt "Aporte de TriciGo por el descuento del
// pasajero" and the cards "que pone TriciGo": four names for one amount.
// ============================================================

import { describe, expect, it } from 'vitest';
import { generateReceiptHTML } from '@tricigo/utils';
import en from '../../../../packages/i18n/src/locales/en/driver.json';
import es from '../../../../packages/i18n/src/locales/es/driver.json';
import pt from '../../../../packages/i18n/src/locales/pt/driver.json';

const LOCALES = { es, en, pt } as const;
const NAME = {
  es: 'Aporte de TriciGo por descuentos',
  en: "TriciGo's contribution for discounts",
  pt: 'Aporte da TriciGo pelos descontos',
} as const;
/** The word the short sentences of the cards share with the name. */
const WORD = { es: /\baporte de TriciGo\b/, en: /\bcontribut(ion|ed)\b.*\bTriciGo\b/, pt: /\baporte da TriciGo\b/ } as const;

describe("TriciGo's contribution for discounts has one name", () => {
  for (const lang of ['es', 'en', 'pt'] as const) {
    it(lang, () => {
      const t = LOCALES[lang];
      expect(t.earnings.breakdown_discount_cover).toBe(NAME[lang]);
      // The trip detail reads the same key: no second name in the file.
      expect(Object.keys(t.trip)).not.toContain('promo_subsidy');
      for (const note of [t.trip_payment.note_promo, t.trip_payment.note_promo_short]) {
        expect(note).toMatch(WORD[lang]);
        expect(note).toContain('{{amount}}');
      }
      expect(JSON.stringify(t)).not.toMatch(/subs[ií]d/i);
    });
  }

  it('the receipt, in its two languages', () => {
    const receipt = {
      receiptNo: 'R-1', rideId: 'r1', date: '2026-12-10T12:00:00Z', pickupAddress: 'A', dropoffAddress: 'B', serviceType: 'Triciclo',
      distanceM: 3000, durationS: 600, paymentMethod: 'Efectivo', exchangeRateUsdCup: null,
      variant: 'driver' as const, passengerName: null, grossFareCup: 1950, commissionRate: 0.15, commissionCup: 293,
      discountCoverCup: 553, tipCup: 0, netCup: 2210,
    };
    expect(generateReceiptHTML(receipt)).toContain(NAME.es);
    expect(generateReceiptHTML(receipt, 'en')).toContain(NAME.en.replace("'", '&#39;'));
  });
});
