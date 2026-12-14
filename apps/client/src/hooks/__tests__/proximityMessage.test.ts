import { describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import {
  getDestinationApproachingMessage,
  getDriverApproachingBannerMessage,
  getDriverApproachingMessage,
} from '../useProximityAlert';
import es from '../../../../../packages/i18n/src/locales/es/rider.json';
import en from '../../../../../packages/i18n/src/locales/en/rider.json';
import pt from '../../../../../packages/i18n/src/locales/pt/rider.json';

vi.mock('@tricigo/utils', () => ({ triggerHaptic: vi.fn(), playSound: vi.fn() }));
vi.mock('@/services/push.service', () => ({ scheduleLocalNotification: vi.fn() }));

describe('pickup proximity copy shared by the notification and banner', () => {
  // Using the named template with an absent name would leave the body without a subject.
  it.each([null, undefined, '', '  '])('uses unnamed copy for %j', (name) => {
    expect(getDriverApproachingMessage(name)).toEqual({
      key: 'ride.driver_approaching_body_no_name', options: {},
    });
  });

  it('preserves the named message when the driver is known', () => {
    expect(getDriverApproachingMessage('Ana')).toEqual({
      key: 'ride.driver_approaching_body', options: { name: 'Ana' },
    });
  });

  // TG-107: no minutes in the notification. A fixed "a ~2 minutos" stayed in the tray while
  // the screen counted down to "~1 min", a second figure for the same wait.
  it.each([
    ['es', es, 'Tu conductor está llegando al punto de recogida', 'Ana está llegando al punto de recogida'],
    ['en', en, 'Your driver is arriving at the pickup point', 'Ana is arriving at the pickup point'],
    ['pt', pt, 'Seu motorista está chegando ao embarque', 'Ana está chegando ao embarque'],
  ] as const)('renders complete copy in %s with and without a name', async (language, resource, unnamed, named) => {
    const i18n = createInstance();
    await i18n.init({ lng: language, resources: { [language]: { rider: resource } }, defaultNS: 'rider' });
    for (const name of [null, '', '  ', 'Ana']) {
      const message = getDriverApproachingMessage(name);
      expect(i18n.t(message.key, message.options)).toBe(name === 'Ana' ? named : unnamed);
    }
  });
});

// QA R9-05: the dropoff proximity notice said "Estás a ~2 minutos de tu destino"
// to a sender who was not in the car.
describe('dropoff proximity copy', () => {
  it('talks about the package on a delivery', () => {
    expect(getDestinationApproachingMessage(true)).toEqual({
      title: 'delivery_trip.approaching_destination_title',
      body: 'delivery_trip.approaching_destination_body',
      bannerBody: 'delivery_trip.approaching_destination_banner_body',
    });
  });

  it('keeps the ride copy on a passenger ride', () => {
    expect(getDestinationApproachingMessage(false)).toEqual({
      title: 'ride.approaching_destination_title',
      body: 'ride.approaching_destination_body',
      bannerBody: 'ride.approaching_destination_banner_body',
    });
  });
});

// TG-71: the banner's badge shows the live minutes, so its body carries none.
// A fixed "~2 minutos" next to "~1 min" was a second, different figure.
describe('banner copy has no minutes of its own', () => {
  it.each([
    ['es', es, 'Tu conductor está llegando al punto de recogida', 'Ana está llegando al punto de recogida'],
    ['en', en, 'Your driver is arriving at the pickup point', 'Ana is arriving at the pickup point'],
    ['pt', pt, 'Seu motorista está chegando ao embarque', 'Ana está chegando ao embarque'],
  ] as const)('pickup banner in %s', async (language, resource, unnamed, named) => {
    const i18n = createInstance();
    await i18n.init({ lng: language, resources: { [language]: { rider: resource } }, defaultNS: 'rider' });
    for (const name of [null, '', '  ', 'Ana']) {
      const message = getDriverApproachingBannerMessage(name);
      const text = i18n.t(message.key, message.options);
      expect(text).toBe(name === 'Ana' ? named : unnamed);
      expect(text).not.toMatch(/\d/);
    }
  });

  it.each([['es', es], ['en', en], ['pt', pt]] as const)('dropoff banner in %s, ride and delivery', async (language, resource) => {
    const i18n = createInstance();
    await i18n.init({ lng: language, resources: { [language]: { rider: resource } }, defaultNS: 'rider' });
    for (const isDelivery of [false, true]) {
      const key = getDestinationApproachingMessage(isDelivery).bannerBody;
      const text = i18n.t(key);
      expect(text).not.toBe(key);
      expect(text).not.toMatch(/\d/);
    }
  });
});
