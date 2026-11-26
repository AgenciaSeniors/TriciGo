import { describe, expect, it, vi } from 'vitest';
import { createInstance } from 'i18next';
import { getDestinationApproachingMessage, getDriverApproachingMessage } from '../useProximityAlert';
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

  it.each([
    ['es', es, 'Tu conductor está a ~2 minutos del punto de recogida', 'Ana está a ~2 minutos del punto de recogida'],
    ['en', en, 'Your driver is ~2 minutes from pickup', 'Ana is ~2 minutes from pickup'],
    ['pt', pt, 'Seu motorista está a ~2 minutos do embarque', 'Ana está a ~2 minutos do embarque'],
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
    });
  });

  it('keeps the ride copy on a passenger ride', () => {
    expect(getDestinationApproachingMessage(false)).toEqual({
      title: 'ride.approaching_destination_title',
      body: 'ride.approaching_destination_body',
    });
  });
});
