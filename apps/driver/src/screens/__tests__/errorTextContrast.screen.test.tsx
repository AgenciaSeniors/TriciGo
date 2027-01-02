// ============================================================
// TG-100: the errors a driver reads, on what is painted behind them.
//
// `<Text color="error">` was the light red #EF4444 everywhere: 3.76:1 on white
// and 3.65:1 on the cream page, where a text needs 4.5:1. Errors now use two inks:
// error.dark on light surfaces and error.onDark on dark ones. The driver app has
// panels that are dark in both themes (sign-in, onboarding) and cards that stay
// white in both (`theme="light"`), where a color that follows the theme would not
// read, so each is measured in both themes.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { flush, getButton, getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, smsPausedResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { colors } from '@tricigo/theme';
import type { DriverProfile, User, Vehicle } from '@tricigo/types';
import { FleetRequestForm } from '@tricigo/ui/fleet/FleetRequestForm';
import { EarningsGoalCard } from '@/components/earnings/EarningsGoalCard';
import { RecentActivitySection, type TransactionWithAmount } from '@/components/earnings/RecentActivitySection';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import LoginScreen from '../../../app/(auth)/login';
import WalletScreen from '../../../app/(tabs)/wallet';
import OnboardingDocumentsScreen from '../../../app/onboarding/documents';
import PendingScreen from '../../../app/onboarding/pending';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';
import DevicesScreen from '../../../app/profile/devices';
import DocumentsScreen from '../../../app/profile/documents';
import PenaltiesScreen from '../../../app/profile/penalties';
import SettingsScreen from '../../../app/profile/settings';
import TicketDetailScreen from '../../../app/profile/ticket-detail';
import VehiclesScreen from '../../../app/profile/vehicles';
import type { Scheme } from './support/nativewindColors';
import { startPhone } from './support/phoneAppearance';
import { measureText, NORMAL_TEXT } from './support/textOnSurface';

vi.mock('react-native', async (importOriginal) => ({
  ...(await import('./support/nativewindColors')).classNameRecorder(await importOriginal<Record<string, unknown>>()),
  ...(await import('./support/phoneAppearance')).reactNative,
}));
vi.mock('nativewind', async () => (await import('./support/phoneAppearance')).nativewind);
vi.mock('react-native-safe-area-context', async (importOriginal) =>
  (await import('./support/textOnSurface')).pageRecorder(await importOriginal<Record<string, unknown>>()));
vi.mock('@/hooks/useNotifications', () => ({ resolveExpoPushToken: vi.fn(), registerPushTokenForUser: vi.fn() }));
vi.mock('../../../modules/driver-overlay', () => ({ default: { canDrawOverlays: () => true }, isDriverOverlayAvailable: false }));
vi.mock('@/lib/overlayPrompt', () => ({ isXiaomiPhone: () => false, openXiaomiPermissions: async () => undefined }));

const DRIVER = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const TICKET = 'c7320000-0000-4000-8000-000000000001';
const user = { id: DRIVER, role: 'driver', full_name: 'Conductor Prueba' } as unknown as User;
const drv = (key: string) => tr(key, { ns: 'driver' });

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user, isAuthenticated: true, isLoading: false });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER, status: 'approved' } as DriverProfile, isOnline: false });
  useOnboardingStore.getState().reset();
});

afterEach(async () => {
  await AsyncStorage.clear();
  startPhone('light');
});

const debit: TransactionWithAmount = {
  id: 'tx-commission', transaction_id: 'tx-commission', created_at: '2026-12-06T18:05:00Z', kind: 'commission',
  account_id: ACCOUNT, account_type: 'tricicoin', net_amount: -371, leg_amounts: [-371],
  txn_type: 'commission', txn_status: 'posted', reference_category: null, ride_id: null,
  payment_intent_id: null, gift_note: null, gift_reversed: null, description: null,
};

const rejectedVehicle = {
  id: '00000000-0000-4000-8000-0000000000a1', driver_id: PROFILE, type: 'moto', make: 'Suzuki', model: 'GN 125',
  year: 2015, color: 'Rojo', plate_number: 'M481516', capacity: 1, accepts_cargo: false, is_active: true,
  accepted_cargo_categories: [], photo_url: null, review_status: 'approved', review_reason: null, has_plate: true,
  removed_at: null, created_at: '2026-12-01T10:00:00Z', updated_at: '2026-12-01T10:00:00Z',
} as unknown as Vehicle;

/** What a loose component sits on: the page of the driver app. */
const PAGE: Record<Scheme, string> = { light: '#FFFBF5', dark: '#0A0E1A' };

/** Each case leaves its text on the screen and says which one it is. */
const CASES: { name: string; base?: Record<Scheme, string>; show: () => Promise<HTMLElement> }[] = [
  {
    // The sign-in and the onboarding: `Screen bg="dark"`, dark in both themes.
    name: 'sign-in: the SMS are paused',
    show: async () => {
      backend.onFunction('send-sms-otp', () => smsPausedResponse());
      await renderScreen(LoginScreen);
      await typeInto(getField('Número de teléfono'), '50000001');
      await press(getButton('Enviar código'));
      return getByText(tr('auth.sms_paused_email_login'));
    },
  },
  {
    name: 'onboarding: the province is missing',
    show: async () => {
      await renderScreen(PersonalInfoScreen);
      await press(getButton(tr('next')));
      return getByText(drv('onboarding.error_province_required'));
    },
  },
  {
    name: 'onboarding: a document that did not upload',
    show: async () => {
      useOnboardingStore.setState({
        driverProfileId: PROFILE,
        documents: useOnboardingStore.getState().documents.map((d) =>
          d.document_type === 'national_id' ? { ...d, error: 'No se pudo subir la foto de prueba' } : d) as never,
      });
      await renderScreen(OnboardingDocumentsScreen);
      return getByText('No se pudo subir la foto de prueba');
    },
  },
  {
    name: 'onboarding: why the application was rejected',
    show: async () => {
      backend.onPath('/rest/v1/driver_profiles', (req) => restRowsResponse(req, [{ id: PROFILE, user_id: DRIVER, status: 'rejected' }]));
      // Where the app reads it since 00822 (#2098, in master).
      backend.onPath('/rest/v1/rpc/get_my_driver_rejection_reason', () => json('La licencia no se lee'));
      await renderScreen(PendingScreen);
      await waitFor(() => getByText('La licencia no se lee'));
      return getByText('La licencia no se lee');
    },
  },
  {
    name: 'documents: why one was rejected',
    show: async () => {
      backend.onPath('/rest/v1/driver_documents', (req) => restRowsResponse(req, [{
        id: 'doc-1', driver_id: PROFILE, document_type: 'national_id', is_verified: false, rejection_reason: 'La foto está borrosa',
        storage_path: 'x', file_name: 'x.jpg', mime_type: 'image/jpeg', uploaded_at: '2026-12-01T00:00:00Z', verified_at: '2026-12-02T00:00:00Z',
      }]));
      await renderScreen(DocumentsScreen);
      const reason = () => Array.from(document.querySelectorAll<HTMLElement>('[data-nw]'))
        .find((el) => el.childElementCount === 0 && el.textContent?.includes('La foto está borrosa'));
      await waitFor(() => expect(reason()).toBeTruthy());
      return reason()!;
    },
  },
  {
    // The surfaces that stay white in both themes.
    name: 'ticket: a message that did not go through',
    show: async () => {
      setSearchParams({ ticketId: TICKET });
      backend.onPath('/rest/v1/support_tickets', (req) => restRowsResponse(req, [{
        id: TICKET, user_id: DRIVER, ride_id: null, category: 'other', subject: 'PRUEBA QA', description: null, status: 'open',
        priority: 'normal', created_at: '2026-12-06T22:00:00Z', updated_at: null, resolved_at: null,
      }]));
      backend.onPath('/rest/v1/ticket_messages', (req) =>
        req.method === 'POST' ? json({ code: '42501', message: 'refused' }, { status: 400 }) : emptyRestResponse(req));
      await renderScreen(TicketDetailScreen);
      const field = () => getField('Escribe un mensaje...');
      await waitFor(field);
      await typeInto(field(), 'Hola soporte');
      await press(field().nextElementSibling as HTMLElement);
      await waitFor(() => getByText(tr('profile.ticket_send_failed')));
      return getByText(tr('profile.ticket_send_failed'));
    },
  },
  {
    name: 'earnings goal: an amount that is not valid',
    show: async () => {
      await renderScreen(EarningsGoalCard, { currentEarnings: 0 });
      await press(getButton(drv('earnings.set_goal')));
      await typeInto(getField(drv('earnings.goal_input')), '-25');
      await press(getButton(drv('earnings.save_goal')));
      return getByText(drv('earnings.goal_invalid'));
    },
  },
  {
    name: 'earnings: an amount that went out',
    show: async () => {
      await renderScreen(RecentActivitySection, {
        transactions: [debit], accountId: ACCOUNT, loading: false, hasMore: false, onLoadMore: () => {},
      });
      await press(getButton('Movimientos'));
      return getByText('−371 CUP');
    },
  },
  {
    name: 'penalties: the amount of one',
    show: async () => {
      backend.onPath('/rest/v1/cancellation_penalties', () => json([
        { id: 'a', reason: 'prueba', amount: 125, created_at: '2026-12-10T16:00:00Z' },
        { id: 'b', reason: 'prueba', amount: 45, created_at: '2026-12-10T16:00:00Z' },
      ]));
      await renderScreen(PenaltiesScreen);
      await flush();
      return getByText('-125 CUP');
    },
  },
  {
    name: 'settings: delete the account',
    show: async () => {
      await renderScreen(SettingsScreen);
      return getByText(tr('profile.delete_account'));
    },
  },
  {
    // The page and the panels that follow the theme.
    name: 'penalties: the total',
    show: async () => {
      backend.onPath('/rest/v1/cancellation_penalties', () => json([
        { id: 'a', reason: 'prueba', amount: 125, created_at: '2026-12-10T16:00:00Z' },
        { id: 'b', reason: 'prueba', amount: 45, created_at: '2026-12-10T16:00:00Z' },
      ]));
      await renderScreen(PenaltiesScreen);
      await flush();
      return getByText('-170 CUP');
    },
  },
  {
    name: 'devices: sign out everywhere',
    show: async () => {
      backend.onPath('/rest/v1/user_known_devices', (req) => restRowsResponse(req, [{
        id: 'row', device_id: 'other', model: 'Un teléfono', platform: 'android', os_version: null, app_version: null,
        first_seen_at: '2026-12-10T12:00:00Z', last_seen_at: '2026-12-10T12:00:00Z',
      }]));
      await renderScreen(DevicesScreen);
      await waitFor(() => getByText(tr('devices.sign_out_all_button')));
      return getByText(tr('devices.sign_out_all_button'));
    },
  },
  {
    name: 'vehicles: delete one',
    show: async () => {
      backend.onPath('/rest/v1/vehicles', (req) => restRowsResponse(req, [rejectedVehicle]));
      await renderScreen(VehiclesScreen);
      await waitFor(() => getByText(drv('vehicles.remove')));
      return getByText(drv('vehicles.remove'));
    },
  },
  {
    name: 'credit: an amount that went out',
    show: async () => {
      backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
        json([{ available_balance: 5371, held_balance: 0, total_earned: 0, total_spent: 371, currency: 'TRC', account_id: ACCOUNT }]));
      backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([debit]));
      await renderScreen(WalletScreen);
      await waitFor(() => getByText('−371 CUP'));
      return getByText('−371 CUP');
    },
  },
  {
    name: 'fleet: a request with fields to fix',
    base: PAGE,
    show: async () => {
      await renderScreen(FleetRequestForm, { ownerUserId: DRIVER, ownerPhone: '+5350000001', requestStore: AsyncStorage, onSubmitted: () => undefined });
      await typeInto(getField(drv('fleet.request_fleet_name')), 'TaxiHabana');
      await typeInto(getField(drv('fleet.request_city')), 'La Habana');
      await press(getByText('Moto'));
      await typeInto(getField(drv('fleet.add_driver_name')), 'Ana Pérez');
      await typeInto(getField(drv('fleet.add_driver_phone')), '123');
      await press(getButton(drv('fleet.request_submit')));
      return getByText(drv('fleet.add_driver_fix_fields'));
    },
  },
];

describe.each(['light', 'dark'] as const)('driver errors in the %s theme (TG-100)', (scheme: Scheme) => {
  it.each(CASES)('$name reads', async ({ show, base }) => {
    startPhone(scheme);
    const { ratio, ink, label } = await measureText(await show(), scheme, base?.[scheme]);
    expect(ratio, label).toBeGreaterThanOrEqual(NORMAL_TEXT);
    // The same red as the error of a field.
    expect([colors.error.dark, colors.error.onDark].map((c) => c.toUpperCase()), label).toContain(ink);
  });
});
