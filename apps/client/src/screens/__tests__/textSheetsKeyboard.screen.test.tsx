// TG-405: use the real sheets and IME listener. As in savedLocationsKeyboard,
// jsdom proves the reserved content boundary, not native caret/button layout.
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions, Keyboard, Platform, TextInput } from 'react-native';
import { cleanupScreens, getButton, getByText, getField, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { rideService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { AddressDetailsSheet } from '@/components/AddressDetailsSheet';
import { FareSplitSheet } from '@/components/FareSplitSheet';
import { RideActiveView } from '@/components/RideActiveView';
import { CreateRecurringRideSheet } from '@/components/CreateRecurringRideSheet';
import WalletScreen from '../../../app/(tabs)/wallet';
import CorporateScreen from '../../../app/profile/corporate';
import HelpScreen from '../../../app/profile/help';

vi.mock('@/services/mapbox.service', () => ({ getRouteETA: vi.fn(async () => null) }));
vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null, default: () => null }));
vi.mock('@tricigo/utils', async (original) => ({
  ...await original<typeof import('@tricigo/utils')>(), fetchRoute: vi.fn(async () => null),
}));

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const USER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const realOS = Platform.OS;
// Native refs are DOM elements in screen-test; RNW omits currentlyFocusedInput.
const inputHost = TextInput as unknown as { State: { currentlyFocusedInput?: () => Element | null } };
const realInputState = inputHost.State;
type Listener = (event: unknown) => void;
const listeners = new Map<string, Set<Listener>>();
let backend: FakeSupabase;
const riderText = (key: string) => tr(key, { ns: 'rider' });

beforeEach(async () => {
  // The scrolling Screen behind the corporate Modal also hears iOS keyboard
  // events. RNW lacks this native API; keep the actual focused sheet field.
  inputHost.State = {
    ...realInputState,
    currentlyFocusedInput: () => {
      const focused = document.activeElement;
      return focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement
        ? focused
        : null;
    },
  };
  listeners.clear();
  vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, listener: Listener) => {
    const set = listeners.get(name) ?? new Set<Listener>();
    set.add(listener);
    listeners.set(name, set);
    return { remove: () => set.delete(listener) };
  }) as never);
  vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 360, height: 800, scale: 2, fontScale: 1 });
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', req => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/wallet_accounts', req => restRowsResponse(req, [{
    id: ACCOUNT, user_id: USER, account_type: 'customer_cash', balance: 2500, held_balance: 0,
  }]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([]));
  useAuthStore.setState({ user: { id: USER, role: 'customer' } as never });
  useRideStore.setState({ splits: [], activeRide: null });
  await backend.signIn({ id: USER });
});

afterEach(async () => {
  // Unmount first: invalidate the background Screen's pending measurements
  // before restoring RNW's State, which has no currentlyFocusedInput method.
  await cleanupScreens();
  (Platform as { OS: string }).OS = realOS;
  inputHost.State = realInputState;
  vi.restoreAllMocks();
});

const cases = [
  {
    name: 'add stop during a ride',
    open: async () => {
      vi.spyOn(rideService, 'subscribeToWaypoints').mockImplementation(() => backend.client.channel('test-keyboard-stops'));
      backend.onPath('/rest/v1/rpc/get_ride_waypoints_with_coords', () => json([]));
      const ride = {
        id: ACCOUNT, customer_id: USER, driver_id: '33333333-3333-4333-8333-333333333333',
        status: 'in_progress', service_type: 'triciclo_basico', ride_mode: 'passenger', payment_method: 'cash',
        pickup_address: 'Test pickup', dropoff_address: 'Test destination',
        pickup_location: { latitude: 23.1352, longitude: -82.3597 },
        dropoff_location: { latitude: 23.1436, longitude: -82.3815 },
        estimated_fare_cup: 2500, estimated_distance_m: 2500, estimated_duration_s: 600,
        created_at: new Date().toISOString(),
      };
      useRideStore.getState().setActiveRide(ride as never);
      useRideStore.getState().setRideWithDriver({ ...ride, driver_name: 'Test driver', driver_rating: 5 } as never);
      await renderScreen(RideActiveView);
      await press(await waitFor(() => getButton(riderText('ride.add_stop'))));
      await act(async () => getField(riderText('ride.search_address')).focus());
    },
    field: () => getField(riderText('ride.search_address')),
    action: () => getByText(riderText('ride.pick_on_map')),
  },
  {
    name: 'recurring ride',
    open: async () => { await renderScreen(CreateRecurringRideSheet, {
      visible: true, onClose: vi.fn(), onCreated: vi.fn(),
    }); },
    field: () => getField(riderText('ride.dropoff_placeholder')),
    action: () => getButton(riderText('recurring.save')),
  },
  {
    name: 'wallet recharge',
    open: async () => {
      await renderScreen(WalletScreen);
      await press(await waitFor(() => getButton(tr('wallet.recharge'))));
    },
    field: () => getField(tr('wallet.recharge_other_amount')),
    action: () => getButton(tr('wallet.pay_with_card')),
  },
  {
    name: 'corporate employee',
    open: async () => {
      const company = { id: ACCOUNT, name: 'Test company', status: 'approved', created_by: USER,
        monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0, allowed_service_types: [] };
      backend.onPath('/rest/v1/corporate_employees', req => restRowsResponse(req, [{
        role: 'admin', corporate_account_id: ACCOUNT, corporate_accounts: company,
      }]));
      backend.onPath('/rest/v1/corporate_accounts', req => restRowsResponse(req, [company]));
      await renderScreen(CorporateScreen);
      await press(await waitFor(() => getButton(riderText('corporate.employees_section'))));
      await press(await waitFor(() => getButton(riderText('corporate.add_employee'))));
    },
    field: () => getField(tr('contact_sheet.phone_placeholder')),
    action: () => queryAllButtons(riderText('corporate.add_employee')).find(node =>
      node.closest('[data-testid="bottom-sheet-panel"]'))!,
  },
  {
    name: 'support ticket',
    open: async () => {
      await renderScreen(HelpScreen);
      await press(await waitFor(() => getButton(tr('profile.help_create_ticket'))));
    },
    field: () => getField(tr('profile.help_description_placeholder')),
    action: () => getButton(tr('profile.help_submit_ticket')),
  },
  {
    name: 'address details',
    open: async () => { await renderScreen(AddressDetailsSheet, {
      visible: true, target: 'pickup', address: 'Test address', onSave: vi.fn(), onClose: vi.fn(),
    }); },
    field: () => getField(riderText('ride.details_placeholder')),
    action: () => getButton(tr('save')),
  },
  {
    name: 'fare split',
    open: async () => { await renderScreen(FareSplitSheet, {
      visible: true, onClose: vi.fn(), rideId: ACCOUNT, estimatedFareTrc: 1701,
    }); },
    field: () => getField('+53 55555555'),
    action: () => getButton(riderText('ride.split_invite')),
  },
];

describe.each(['android', 'ios'])('text sheets with keyboard on %s (TG-405)', os => {
  it.each(cases)('$name reserves space for its field and primary action', async sheet => {
    (Platform as { OS: string }).OS = os;
    await sheet.open();
    const field = sheet.field();
    const action = sheet.action();
    const panel = field.closest<HTMLElement>('[data-testid="bottom-sheet-panel"]')!;
    expect(panel).not.toBeNull();
    expect(panel.contains(action)).toBe(true);
    const basePadding = panel.style.paddingBottom;
    await act(async () => field.focus());
    expect(document.activeElement).toBe(field);
    await act(async () => listeners.get('keyboardDidShow')?.forEach(listener => listener({
      endCoordinates: { screenX: 0, screenY: 500, width: 360, height: 300 },
    })));
    if (os === 'android') {
      // Both nodes belong to the content whose lower boundary is lifted above
      // y=500 in the unresized 800 dp Modal window (RN 0.83).
      expect(800 - parseFloat(panel.style.paddingBottom)).toBeLessThanOrEqual(500);
      await act(async () => listeners.get('keyboardDidHide')?.forEach(listener => listener({})));
      expect(panel.style.paddingBottom).toBe(basePadding);
    } else {
      expect(panel.style.paddingBottom).toBe(basePadding);
    }
  });
});
