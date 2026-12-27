// ============================================================
// TG-109: what TriciGo pays the driver for a passenger's discount has one name, the one of the
// lines of the fare and of the receipts (trip.promo_subsidy, which fareWords.test.ts ties to the
// PDF and the e-mail). The note under the three figures of a trip uses it too: it was "aporte de
// TriciGo" there and "subsidio de la promoción" in the detail, two names for one amount.
// ============================================================

import { describe, expect, it } from 'vitest';
import en from '../../../../packages/i18n/src/locales/en/driver.json';
import es from '../../../../packages/i18n/src/locales/es/driver.json';
import pt from '../../../../packages/i18n/src/locales/pt/driver.json';

describe("what TriciGo adds for a passenger's discount has one name", () => {
  it.each([['es', es], ['en', en], ['pt', pt]] as const)('%s', (_, t) => {
    expect(t.trip_payment.note_promo.toLowerCase()).toContain(t.trip.promo_subsidy.toLowerCase());
    expect(t.trip_payment.note_promo).toContain('{{amount}}');
  });
});
