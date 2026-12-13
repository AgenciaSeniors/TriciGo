import { beforeEach, expect, it, vi } from 'vitest';
import { referralService, walletService } from '@tricigo/api';
import { useColorScheme } from 'nativewind';
import { getButton, getByText, getField, isDisabled, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { AddContactSheet } from '@/components/AddContactSheet';
import { DeliveryPhotoSheet } from '@/components/DeliveryPhotoSheet';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';
import DriverReferralScreen from '../../../app/profile/referral';

vi.mock('nativewind', () => ({ useColorScheme: vi.fn() }));
vi.mock('@/lib/ensureDriverProfile', () => ({ ensureDriverProfile: async () => {} }));

const driver = (key: string) => tr(key, { ns: 'driver' });
const noop = () => {};

function expectReason(title: string, ...messages: string[]) {
  const button = getButton(title);
  expect(isDisabled(button)).toBe(messages.length > 0);
  expect(button.parentElement?.querySelector('[aria-live="polite"]')?.textContent).toBe(messages.join(' '));
}

beforeEach(() => {
  vi.mocked(useColorScheme).mockReturnValue({ colorScheme: 'light', setColorScheme: noop, toggleColorScheme: noop });
  useAuthStore.getState().setUser({ id: 'driver-1' } as never);
  useOnboardingStore.getState().reset();
});

it('lists empty vehicle fields and enables Next when they are filled', async () => {
  await renderScreen(VehicleInfoScreen);
  const title = tr('next');
  const missing = (...keys: string[]) => tr('onboarding.vehicle_missing_fields', {
    ns: 'driver', fields: keys.map((key) => driver(`onboarding.${key}`)).join(', '),
  });
  const details = ['vehicle_make', 'vehicle_model', 'vehicle_year', 'vehicle_color', 'plate_number'];
  expectReason(title, missing('vehicle_type', ...details, 'max_passengers'));
  expect(getComputedStyle(getButton(title)).backgroundColor).toBe('rgb(38, 38, 38)');

  await press(getByText(driver('onboarding.moto')));
  expectReason(title, missing(...details));
  for (const [key, value] of Object.entries({
    vehicle_make: 'Test make', vehicle_model: 'Test model', vehicle_year: '2024', vehicle_color: 'Blue',
  })) {
    await typeInto(getField(driver(`onboarding.${key}`)), value);
  }
  expectReason(title, missing('plate_number'));
  // A moto can go without a plate (00745): ticking the box leaves nothing missing.
  const noPlate = driver('vehicles.no_plate_checkbox');
  await press(getByText(noPlate));
  expectReason(title);
  await press(getByText(noPlate));
  expectReason(title, missing('plate_number'));
  await typeInto(getField(driver('onboarding.plate_number')), 'P123456');
  expectReason(title);
});

it('asks for all four delivery code digits on the dark card', async () => {
  await renderScreen(DeliveryPhotoSheet, { rideId: 'ride-1', onPhotoUploaded: noop });
  const title = driver('trip.validate_otp');
  expectReason(title, driver('trip.otp_must_be_4_digits'));
  expect(getComputedStyle(getButton(title)).backgroundColor).toBe('rgb(38, 38, 38)');
  await typeInto(getField(driver('trip.otp_input_a11y')), '123');
  expectReason(title, driver('trip.otp_must_be_4_digits'));
  await typeInto(getField(driver('trip.otp_input_a11y')), '1234');
  expectReason(title);
});

it('requires a contact name and phone before saving', async () => {
  await renderScreen(AddContactSheet, { visible: true, userId: 'driver-1', onClose: noop, onAdded: noop });
  const title = tr('save');
  expectReason(title, tr('trusted_contacts.name_required'), tr('trusted_contacts.phone_required'));
  await typeInto(getField(tr('trusted_contacts.name')), 'Ana Example');
  expectReason(title, tr('trusted_contacts.phone_required'));
  await typeInto(getField(tr('trusted_contacts.phone')), '55501234');
  expectReason(title);
});

it('asks for the referral code on the fixed white card even in dark mode', async () => {
  vi.mocked(useColorScheme).mockReturnValue({ colorScheme: 'dark', setColorScheme: noop, toggleColorScheme: noop });
  vi.spyOn(referralService, 'getOrCreateReferralCode').mockResolvedValue('TEST1234');
  vi.spyOn(referralService, 'getReferralHistory').mockResolvedValue([]);
  vi.spyOn(referralService, 'hasBeenReferred').mockResolvedValue(false);
  vi.spyOn(walletService, 'getConfigValue').mockResolvedValue(null);
  await renderScreen(DriverReferralScreen);
  const title = tr('profile.referral_apply');
  await waitFor(() => getButton(title));
  expectReason(title, tr('profile.referral_code_missing'));
  const reason = getByText(tr('profile.referral_code_missing'));
  expect(getComputedStyle(reason).color).toBe('rgb(82, 82, 82)');
  await typeInto(getField(tr('profile.referral_enter_code')), 'TEST5678');
  expectReason(title);
});
