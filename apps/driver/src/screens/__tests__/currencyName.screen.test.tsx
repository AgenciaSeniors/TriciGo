// ============================================================
// TG-81: the driver's balance and amounts are "TriciCoin" too (Eduardo,
// 2026-12-08), not "Crédito", "Crédito de comisión", "TC" or "TRC".
//
// The driver screens the branch changed, drawn for real with a backend that
// answers what each screen needs.
// ============================================================
import { createElement, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import { useDriverRideStore } from '@/stores/ride.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import TabLayout from '../../../app/(tabs)/_layout';
import TripDetailScreen from '../../../app/trip/[id]';
import RechargeScreen from '../../../app/wallet/recharge';
import { TripCompleteView } from '@/components/trip/TripCompleteView';

// The tab bar: each tab's label and header title as text.
vi.mock('expo-router', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  const Tabs = Object.assign(
    ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    {
      Screen: ({ name, options }: { name: string; options?: { title?: string; tabBarLabel?: string } }) =>
        createElement('p', { 'data-tab': name }, `${options?.tabBarLabel ?? ''}|${options?.title ?? ''}`),
    },
  );
  return { ...actual, Tabs };
});
vi.mock('@/components/NotificationPermissionSheet', () => ({ NotificationPermissionSheet: () => null }));
vi.mock('@/components/UpdateAvailableSheet', () => ({ UpdateAvailableSheet: () => null }));
vi.mock('@/components/MarketingConsentSheet', () => ({ MarketingConsentSheet: () => null }));
// Native pieces the screens only need to exist: the card checkout WebView and the trip
// actions hook (it loads the Expo native runtime).
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));
vi.mock('@/hooks/useDriverRide', () => ({ useDriverRideActions: () => ({ clearCompletedTrip: vi.fn() }) }));
// The card payment itself (NETOPIA's hosted page) is not drawn here: the intent comes back
// with a link and the poll says the payment went through, as after a real card payment.
vi.mock('@tricigo/api/services/payment', async (importOriginal) => {
  const actual = await importOriginal<{ paymentService: object }>();
  return {
    ...actual,
    paymentService: {
      ...actual.paymentService,
      createRechargeIntent: vi.fn(async () => ({
        intentId: 'pi000000-0000-4000-8000-000000000001',
        redirectUrl: 'https://secure.netopia.example/pay',
        chargeUsd: 20.6,
        amountCupCredited: 10000,
      })),
      pollIntentStatus: vi.fn(async () => ({ status: 'completed' })),
    },
  };
});

const DRIVER_USER = 'd0000000-0000-4000-8000-000000000001';
const DRIVER_PROFILE = 'dp000000-0000-4000-8000-000000000001';
const RIDE_ID = 'r0000000-0000-4000-8000-000000000001';

/** Any other name for the driver's balance. */
const OLD_NAMES = /Cr[eé]dito de comisi[oó]n|Cr[eé]ditos? de viaje|\bTRC\b|\bTC\b/;

const RIDE = {
  id: RIDE_ID, customer_id: 'c0000000-0000-4000-8000-000000000001', driver_id: DRIVER_PROFILE, status: 'completed',
  service_type: 'triciclo_basico', payment_method: 'tricicoin', ride_mode: 'passenger',
  estimated_fare_cup: 2000, estimated_fare_trc: 2000, final_fare_cup: 2000, final_fare_trc: 2000,
  discount_amount_cup: 0, tip_amount: 0, pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional',
  created_at: '2026-12-08T12:00:00Z', completed_at: '2026-12-08T12:20:00Z',
};

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: DRIVER_USER, phone: '+5350000002' });
  useAuthStore.setState({ user: { id: DRIVER_USER, phone: '+5350000002' } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: DRIVER_PROFILE, user_id: DRIVER_USER } as never });
  useDriverRideStore.setState({ activeTrip: null });
});

describe("TG-81: the driver's balance is TriciCoin", () => {
  it('the wallet tab and its header', async () => {
    await renderScreen(TabLayout);
    const tab = await waitFor(() => document.querySelector('[data-tab="wallet"]') as HTMLElement);
    expect(tab.textContent).toBe('TriciCoin|TriciCoin');
  }, 30000);

  it('the wallet screen title', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('TriciCoin'));
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the recharge screen', async () => {
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('Estos TriciCoin no son reembolsables'));
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('a finished recharge: the amount credited in TriciCoin (cross-review R1-02)', async () => {
    await renderScreen(RechargeScreen);
    await press(await waitFor(() => getByText('20 USD')));
    await press(getButton('Pagar con tarjeta'));

    await waitFor(() => expect(screenText()).toContain('¡Recarga exitosa!'));
    expect(screenText()).toMatch(/\+10[.,]?000 TriciCoin/);
    expect(screenText()).toContain('20.60 USD');
    expect(screenText()).not.toMatch(/[$↗]/);
    expect(screenText()).toContain('Tu saldo TriciCoin se actualizó.');
    expect(screenText()).not.toMatch(OLD_NAMES);
    expect(screenText()).not.toMatch(/cr[eé]dito de comisi[oó]n/i);
  }, 30000);

  it('a finished TriciCoin trip: the commission in TriciCoin', async () => {
    useDriverRideStore.setState({ activeTrip: RIDE as never });
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ ride_id: RIDE_ID, snapshot_type: 'final', commission_rate: 0.15, commission_amount: 300 }]),
    );
    await renderScreen(TripCompleteView);
    // TG-109: the close shows the commission with the other two figures, in TriciCoin on a
    // TriciCoin ride (15 % of 2,000).
    await waitFor(() => expect(
      document.querySelector('[data-testid="driver-payment-commission"]')?.textContent,
    ).toMatch(/300 TriciCoin$/));
    expect(screenText()).toMatch(/1[.,\s]?700 TriciCoin/);
    // A TriciCoin trip writes its commission in TriciCoin alone (Eduardo, 23/12).
    await waitFor(() => expect(screenText()).toContain('-300 TriciCoin'));
    expect(screenText()).not.toContain('(= 300 TriciCoin)');
    expect(screenText()).toContain('1 CUP = 1 TriciCoin');
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the trip detail: the commission in TriciCoin', async () => {
    setSearchParams({ id: RIDE_ID });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [RIDE]));
    backend.onPath('/rest/v1/ride_pricing_snapshots', (req) =>
      restRowsResponse(req, [{ ride_id: RIDE_ID, snapshot_type: 'final', commission_rate: 0.15, commission_amount: 300 }]),
    );
    await renderScreen(TripDetailScreen);
    // TG-109: the detail shows the close's three figures, in TriciCoin on a TriciCoin ride.
    await waitFor(() => expect(
      document.querySelector('[data-testid="driver-payment-commission"]')?.textContent,
    ).toMatch(/300 TriciCoin$/));
    expect(screenText()).toMatch(/1[.,\s]?700 TriciCoin/);
    expect(screenText()).not.toMatch(OLD_NAMES);
    // A ride has one currency (TG-102): "(= 300 TriciCoin)" is only for a ride in CUP.
    expect(screenText()).not.toContain('(= ');
    expect(screenText()).toContain('1 CUP = 1 TriciCoin');
  }, 30000);
});
