import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';
import {
  getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto,
} from '@tricigo/screen-test/dom';
import { NativeGuestRideForm } from '@/components/GuestRideForm';
import { useRideStore } from '@/stores/ride.store';

const store = useRideStore.getState;
const contact = { name: 'Mara Prueba', phone: '5 000 0100' };
const label = (key: string) => String(i18n.t('guest_ride.' + key, { ns: 'rider' }));

// Each change starts on an immediate, unshared Triciclo ride paid in cash.
const modes: [string, (active: boolean) => void][] = [
  ['scheduled', on => store().setScheduledAt(on ? new Date('2035-01-01T15:00:00Z') : null)],
  ['shared', on => store().setShareRide(on)],
  ['company', on => store().setCorporateAccount(on ? { id: 'test-company', name: 'Empresa' } : null)],
  ['delivery', on => store().setServiceType(on ? 'mensajeria' : 'triciclo_basico')],
  ['cargo', on => store().setServiceType(on ? 'triciclo_cargo' : 'triciclo_basico')],
  ['mixed payment', on => store().setPaymentMethod(on ? 'mixed' : 'cash')],
  ['guest bookings disabled', on => useRideStore.setState({ guestRidesEnabled: !on })],
];

async function enterContact() {
  await renderScreen(NativeGuestRideForm);
  await press(getButton(label('guest')));
  await typeInto(getField(label('name')), contact.name);
  await typeInto(getField(label('phone')), contact.phone);
  expect(screenText()).toContain(label('payer'));
  expect(store().draft.guest).toEqual(contact);
}

async function expectFreshGuest() {
  expect(getButton(label('self'))).toBeDefined();
  expect(screenText()).not.toContain(label('payer'));
  await press(getButton(label('guest')));
  expect(getField(label('name')).value).toBe('');
  expect(getField(label('phone')).value).toBe('');
}

describe.each(['es', 'en', 'pt'])('native guest booking in %s', lang => {
  beforeEach(async () => {
    useRideStore.setState({ ...useRideStore.getInitialState(), guestRidesEnabled: true }, true);
    await i18n.changeLanguage(lang);
  });

  it.each(modes)('discards the previous contact after switching to %s', async (_, toggle) => {
    await enterContact();
    await act(async () => toggle(true));
    expect(queryAllButtons(label('guest'))).toHaveLength(0);
    expect(screenText()).not.toContain(label('payer'));
    expect(store().draft.guest).toBeNull();

    await act(async () => toggle(false));
    await expectFreshGuest();
  });

  it('keeps the contact for TriciCoin and clears it when I choose to ride myself', async () => {
    await enterContact();
    await act(async () => store().setPaymentMethod('tricicoin'));
    expect(getField(label('name')).value).toBe(contact.name);
    expect(getField(label('phone')).value).toBe(contact.phone);

    await press(getButton(label('self')));
    expect(store().draft.guest).toBeNull();
    await expectFreshGuest();
  });
});
