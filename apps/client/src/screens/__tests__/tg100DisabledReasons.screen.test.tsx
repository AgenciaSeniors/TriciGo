import { beforeEach, expect, it, vi } from 'vitest';
import { customerService, referralService, rideService, suggestionsService, walletService } from '@tricigo/api';
import { FareBreakdownCard } from '@tricigo/ui/FareBreakdownCard';
import { MenuRow } from '@tricigo/ui/MenuRow';
import { StatCard } from '@tricigo/ui/StatCard';
import { AddFleetDriverForm } from '@tricigo/ui/fleet/AddFleetDriverForm';
import { colors, cubanDark, cubanLight } from '@tricigo/theme';
import { contrast, toHex } from '../../__tests__/contrast';
import { getButton, getByText, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { setThemeMode, themeStore } from '@/stores/theme.store';
import { contrast as contrastOf, over } from './colour';
import EditProfileScreen from '../../../app/profile/edit';
import ReferralScreen from '../../../app/profile/referral';
import SavedLocationsScreen from '../../../app/profile/saved-locations';
import { CreateRecurringRideSheet } from '@/components/CreateRecurringRideSheet';
import { EditRecurringRideSheet } from '@/components/EditRecurringRideSheet';
import { FareSplitSheet } from '@/components/FareSplitSheet';

vi.mock('@expo/vector-icons', async (importOriginal) => ({
  ...await importOriginal<typeof import('@expo/vector-icons')>(),
  Ionicons: ({ name, color }: { name: string; color?: string }) => (
    <span data-test-icon={name} style={{ color }} />
  ),
}));
vi.mock('@react-native-community/datetimepicker', () => ({ default: () => null }));
vi.mock('@/components/ConfirmLocationScreen', () => ({ ConfirmLocationScreen: () => null }));
vi.mock('@/components/AddressSearchInput', () => ({
  AddressSearchInput: ({ placeholder, onSelect }: {
    placeholder: string;
    onSelect: (address: string, location: { latitude: number; longitude: number }) => void;
  }) => <button onClick={() => onSelect('Calle de prueba', { latitude: 23, longitude: -82 })}>{placeholder}</button>,
}));

const rider = (key: string) => tr(key, { ns: 'rider' });
const driver = (key: string) => tr(key, { ns: 'driver' });
const noop = () => {};

function expectReason(title: string, ...messages: string[]) {
  const button = getButton(title);
  expect(isDisabled(button)).toBe(messages.length > 0);
  expect(button.parentElement?.querySelector('[aria-live="polite"]')?.textContent).toBe(messages.join(' '));
}

beforeEach(() => {
  useAuthStore.getState().setUser({ id: 'rider-1', full_name: 'Ana Example', email: 'ana@example.com' } as never);
  vi.spyOn(suggestionsService, 'getDestinationSuggestions').mockResolvedValue([]);
  vi.spyOn(customerService, 'ensureProfile').mockResolvedValue({ saved_locations: [] } as never);
});

it('requires a name and a real change before saving the profile', async () => {
  await renderScreen(EditProfileScreen);
  expect(toHex(getComputedStyle(getByText(tr('profile.change_photo'))).color)).toBe(colors.link.onLight.toLowerCase());
  const name = getField(tr('profile.name'));
  const email = getField(tr('profile.email'));
  expectReason(tr('save'), tr('profile.save_no_changes'));

  await typeInto(name, '  ');
  expectReason(tr('save'), tr('profile.name_required'));
  await typeInto(name, 'Ana Test');
  expectReason(tr('save'));
  await typeInto(name, 'Ana Example');
  await typeInto(email, '');
  expectReason(tr('save'));
  await typeInto(email, ' ANA@example.com ');
  expectReason(tr('save'), tr('profile.save_no_changes'));
});

it('requires the fleet driver name and phone, with optional fields empty', async () => {
  await renderScreen(AddFleetDriverForm, {
    fleetId: 'fleet-1', corporateAccountId: 'business-1', onBack: noop,
    onPickLicense: async () => null, onAdded: noop,
  });
  const title = driver('fleet.add_driver');
  const phoneMissing = driver('fleet.add_driver_phone_required');
  expectReason(title, driver('fleet.add_driver_name_required'), phoneMissing);
  await typeInto(getField(driver('fleet.add_driver_name')), 'Ana Example');
  expectReason(title, phoneMissing);
  await typeInto(getField(driver('fleet.add_driver_phone')), '55501234');
  expectReason(title);
});

it('explains which route details and days are missing when creating a recurring ride', async () => {
  await renderScreen(CreateRecurringRideSheet, { visible: true, onClose: noop, onCreated: noop });
  const title = rider('recurring.save');
  const dayMissing = rider('recurring.days_missing');
  expectReason(title, rider('recurring.pickup_missing'), rider('recurring.dropoff_missing'), dayMissing);
  await press(getButton(rider('ride.pickup_placeholder')));
  await press(getButton(rider('ride.dropoff_placeholder')));
  expectReason(title, dayMissing);
  await press(getByText(rider('recurring.day_mon')));
  expectReason(title);
});

// Seen on the emulator (P22): what is missing to save touched the "Cancelar" button.
it.each([
  ['creating', CreateRecurringRideSheet, 'recurring.save', { onCreated: noop }],
  ['editing', EditRecurringRideSheet, 'recurring.save_changes', {
    onUpdated: noop,
    ride: { id: 'recurring-1', days_of_week: [], time_of_day: '08:00', service_type: 'triciclo_basico', payment_method: 'cash' } as never,
  }],
])('%s a recurring ride: what is missing leaves room before Cancelar, and the days are easy to touch', async (_, Sheet, save, props) => {
  await renderScreen(Sheet as typeof CreateRecurringRideSheet, { visible: true, onClose: noop, ...props } as never);
  expect(getByText(new RegExp(rider('recurring.days_missing')))).toBeDefined();
  const cancel = getButton(tr('cancel'));
  const box = cancel.parentElement!;
  expect(getButton(rider(save)).parentElement!.parentElement).toBe(box);
  expect(parseFloat(getComputedStyle(box).rowGap || getComputedStyle(box).gap)).toBeGreaterThanOrEqual(12);

  const days = Array.from(document.querySelectorAll<HTMLElement>('[role="checkbox"]'));
  expect(days).toHaveLength(7);
  for (const day of days) expect(parseFloat(getComputedStyle(day).minHeight)).toBeGreaterThanOrEqual(44);
  expect(days[0]!.getAttribute('aria-checked')).toBe('false');
  await press(days[0]!);
  expect(days[0]!.getAttribute('aria-checked')).toBe('true');
});

// In the dark theme the chosen vehicle and payment were white on white.
it.each(['light', 'dark'] as const)('the vehicle and the payment of a recurring ride are readable in the %s theme', async (mode) => {
  const theme = themeStore.getState().mode;
  setThemeMode(mode);
  try {
    await renderScreen(CreateRecurringRideSheet, { visible: true, onClose: noop, onCreated: noop });
    const page = (mode === 'dark' ? cubanDark : cubanLight).bg.paper;
    const options = Array.from(document.querySelectorAll<HTMLElement>('[role="radio"]'));
    expect(options.map((option) => option.getAttribute('aria-checked'))).toEqual(['true', 'false', 'false', 'true', 'false']);
    for (const option of options) {
      const label = Array.from(option.children).at(-1)!;
      const under = over(getComputedStyle(option).backgroundColor, page);
      expect(contrastOf(getComputedStyle(label).color, under), option.textContent!).toBeGreaterThanOrEqual(4.5);
      expect(parseFloat(getComputedStyle(option).minHeight)).toBeGreaterThanOrEqual(44);
    }
  } finally {
    setThemeMode(theme);
  }
});

it('asks for a day when editing a recurring ride after its last day is removed', async () => {
  await renderScreen(EditRecurringRideSheet, {
    visible: true,
    onClose: noop,
    onUpdated: noop,
    ride: {
      id: 'recurring-1', days_of_week: [1], time_of_day: '08:00', service_type: 'triciclo_basico',
      payment_method: 'tricicoin', pickup_address: 'Start', dropoff_address: 'End',
    } as never,
  });
  const title = rider('recurring.save_changes');
  expectReason(title);
  await press(getByText(rider('recurring.day_mon')));
  expectReason(title, rider('recurring.days_missing'));
  await press(getByText(rider('recurring.day_mon')));
  expectReason(title);
});

it('asks for the phone to invite someone to split a fare', async () => {
  vi.spyOn(rideService, 'getSplitsForRide').mockResolvedValue([]);
  await renderScreen(FareSplitSheet, { visible: true, rideId: 'ride-1', estimatedFareTrc: 500, onClose: noop });
  const title = rider('ride.split_invite');
  expectReason(title, rider('ride.split_phone_missing'));
  await typeInto(getField('+53 55555555'), '55501234');
  expectReason(title);
});

it('asks for the referral code until the rider enters one', async () => {
  vi.spyOn(referralService, 'getOrCreateReferralCode').mockResolvedValue('TEST1234');
  vi.spyOn(referralService, 'getReferralHistory').mockResolvedValue([]);
  vi.spyOn(referralService, 'hasBeenReferred').mockResolvedValue(false);
  vi.spyOn(walletService, 'getConfigValue').mockResolvedValue(null);
  await renderScreen(ReferralScreen);
  const title = tr('profile.referral_apply');
  await waitFor(() => getButton(title));
  expectReason(title, tr('profile.referral_code_missing'));
  await typeInto(getField(tr('profile.referral_enter_code')), 'TEST5678');
  expectReason(title);
});

it('asks for a name and a selected address before saving a place', async () => {
  await renderScreen(SavedLocationsScreen);
  const addPlace = await waitFor(() => getByText(tr('profile.add_location')));
  await press(addPlace);
  expect(screenText()).toContain(tr('profile.location_name_missing'));
  expectReason(tr('save'), tr('profile.location_name_missing'), tr('profile.location_address_missing'));
  await typeInto(getField(tr('profile.location_label')), 'Test place');
  expectReason(tr('save'), tr('profile.location_address_missing'));
  await press(getButton(tr('profile.location_address_placeholder')));
  expectReason(tr('save'));
});

it('uses readable foregrounds for flat trends, menu chevrons and fare detail icons', async () => {
  await renderScreen(() => (
    <>
      <StatCard icon="stats-chart" value="0" label="Trips" trend={{ direction: 'neutral', label: 'No change' }} />
      <MenuRow icon="settings-outline" label="Settings" />
      <FareBreakdownCard
        title="Fare"
        baseFareCup={100}
        distanceM={1500}
        perKmRateCup={10}
        durationS={300}
        perMinRateCup={10}
        surgeMultiplier={1}
        totalCup={150}
        totalTrc={150}
        totalLabel="Total"
        minFareApplied
        minFareNote="Minimum fare"
        fareRangeMinTrc={145}
        fareRangeMaxTrc={155}
        labels={{ baseFare: 'Base', distanceCharge: 'Distance', timeCharge: 'Time' }}
      />
    </>
  ));
  const foreground = (element: Element) => toHex(getComputedStyle(element).color);
  const icon = (name: string) => document.querySelector(`[data-test-icon="${name}"]`)!;
  expect(contrast(foreground(getByText('No change')), cubanLight.bg.elev2)).toBeGreaterThanOrEqual(4.5);
  expect(contrast(foreground(icon('chevron-forward')), cubanLight.bg.paper)).toBeGreaterThanOrEqual(3);
  for (const name of ['information-circle-outline', 'swap-horizontal-outline']) {
    expect(contrast(foreground(icon(name)), colors.brand.white)).toBeGreaterThanOrEqual(3);
  }
});
