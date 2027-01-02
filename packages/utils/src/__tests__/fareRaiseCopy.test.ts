import { describe, expect, it } from 'vitest';
import enRider from '../../../i18n/src/locales/en/rider.json';
import esRider from '../../../i18n/src/locales/es/rider.json';
import ptRider from '../../../i18n/src/locales/pt/rider.json';
import enWeb from '../../../i18n/src/locales/en/web.json';
import esWeb from '../../../i18n/src/locales/es/web.json';
import ptWeb from '../../../i18n/src/locales/pt/web.json';

// A successful raise can return offers_notified = 0. Even a pending offer
// does not prove that the driver's phone received a notification.
describe.each([
  { locale: 'es', app: esRider.home, web: esWeb.track, expected: 'Subiste tu oferta a {{price}}.' },
  { locale: 'en', app: enRider.home, web: enWeb.track, expected: 'You raised your offer to {{price}}.' },
  { locale: 'pt', app: ptRider.home, web: ptWeb.track, expected: 'Você aumentou sua oferta para {{price}}.' },
])('fare raise receipt in $locale', ({ app, web, expected }) => {
  it.each([
    ['rider', app.fare_raise_done],
    ['web', web.fare_raise_done],
  ])('confirms only the new price on %s when no driver is available', (_, receipt) => {
    expect(receipt).toBe(expected);
  });
});
