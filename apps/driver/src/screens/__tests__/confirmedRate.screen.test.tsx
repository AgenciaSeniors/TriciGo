import { act } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import TripsScreen from '../../../app/(tabs)/trips';

const DRIVER = '11111111-1111-4111-8111-111111111111';
const PROFILE = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
let backend: FakeSupabase;
beforeEach(async () => {
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () => json([{
    available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT,
  }]));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
    id: ACCOUNT, balance: 5371, held_balance: 0, balance_usd_cents: null, migration_rate: null,
    anchor_usd_cents: 148, unbacked_cup: 3925,
  }]));
  // TG-122: the screen reads the net movement per account (00778).
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([{
    transaction_id: 'bonus', account_id: ACCOUNT, txn_type: 'promo_credit', kind: 'bonus', txn_status: 'posted',
    net_amount: 5000, leg_amounts: [5000], created_at: new Date().toISOString(), has_more: false,
  }]));
  backend.onPath('/rest/v1/exchange_rates', () => json(null));
  backend.onPath('/rest/v1/platform_config', () => json(null));
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
});

describe('TG-167 driver optional FX', () => {
  it('keeps CUP and movements with no fabricated balance equivalent', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('5,371 CUP'));
    expect(screenText()).toContain('5,000');
    expect(screenText()).not.toContain('≈');
    expect(screenText()).not.toContain('con valor protegido');
  });

  it('loads the wallet while FX is pending and refreshes to a real rate with protected semantics', async () => {
    const releases: Array<(r: Response) => void> = [];
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => releases.push(resolve)));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('5,371 CUP'));
    expect(screenText()).not.toContain('≈');
    await act(async () => releases.forEach((resolve) => resolve(json(null))));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).toContain('≈ 5.54 USD · 1.48 USD con valor protegido'));
  });

  it('an older FX reply cannot replace the later refresh', async () => {
    const releases: Array<(r: Response) => void> = [];
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => releases.push(resolve)));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(releases.length).toBeGreaterThan(0));
    const olderCount = releases.length;
    await act(async () => refocusScreens());
    await waitFor(() => expect(releases.length).toBeGreaterThan(olderCount));
    await act(async () => releases.slice(olderCount).forEach((resolve) => resolve(json({ usd_cup_rate: 970 }))));
    await waitFor(() => expect(screenText()).toContain('≈ 5.54 USD'));
    await act(async () => releases.slice(0, olderCount).forEach((resolve) => resolve(json({ usd_cup_rate: 520 }))));
    expect(screenText()).toContain('≈ 5.54 USD');
    expect(screenText()).not.toContain('10.33');
  });

  it.each([null, 0, -970])('a canceled trip with a fee and stored rate %s keeps only its original CUP', async (rate) => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      id: '44444444-4444-4444-8444-444444444444', driver_id: PROFILE, status: 'canceled',
      pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba', payment_method: 'cash',
      estimated_fare_cup: 2000, cancellation_fee_cup: 1040, final_fare_cup: null, exchange_rate_usd_cup: rate, created_at: new Date().toISOString(),
    }]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    expect(screenText()).not.toContain('≈');
  });
});

// TG-102: one rate per screen. Each trip card used its ride's stored rate, so the list mixed
// rates (980, 1,336 in QA). Every card now uses one read of today's rate.
describe('TG-102 driver trips list: one rate', () => {
  // The detail already said it (TG-123): the list showed the estimate as if it had been charged.
  it('a canceled trip says its fee, or that nothing was charged', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { ...trip('44444444-4444-4444-8444-444444444444', 970), cancellation_fee_cup: 200 },
      { ...trip('55555555-5555-4555-8555-555555555555', 970), cancellation_fee_cup: 0 },
    ]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain('Tarifa de cancelación: 200 CUP'));
    expect(screenText()).toContain('No se cobró nada');
    expect(screenText()).not.toContain('2,000 CUP');
    expect(screenText().match(/≈/g)).toHaveLength(1);
  });

  const trip = (id: string, rate: number) => ({
    id, driver_id: PROFILE, status: 'canceled', pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba',
    payment_method: 'cash', estimated_fare_cup: 2000, cancellation_fee_cup: 1040, final_fare_cup: null, exchange_rate_usd_cup: rate, created_at: new Date().toISOString(),
  });

  it('converts every card at today\'s rate, not at each ride\'s stored one', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      trip('44444444-4444-4444-8444-444444444444', 520), trip('55555555-5555-4555-8555-555555555555', 1336),
    ]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText().match(/1,040 CUP/g)?.length).toBeGreaterThanOrEqual(2));
    await waitFor(() => expect(screenText().match(/≈ 1\.07 USD/g)).toHaveLength(2));
    expect(screenText()).not.toContain('2.00 USD');
    expect(screenText()).not.toContain('0.78 USD');
  });

  // TG-102 R1-03: "Reintentar" and a profile that arrives late read the trips but not the rate.
  it('"Reintentar" reads today\'s rate again with the trips', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/rides', () => json({ message: 'unavailable' }, { status: 503 }));
    await renderScreen(TripsScreen);
    const retry = await waitFor(() => getButton('Reintentar'));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip('44444444-4444-4444-8444-444444444444', 520)]));
    await press(retry);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    await waitFor(() => expect(screenText()).toContain('≈ 1.07 USD'));
  });

  it('a profile that arrives after the screen mounts reads the rate too', async () => {
    useDriverStore.setState({ profile: null });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip('44444444-4444-4444-8444-444444444444', 520)]));
    await renderScreen(TripsScreen);
    await act(async () => useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never }));
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    await waitFor(() => expect(screenText()).toContain('≈ 1.07 USD'));
  });

  it('shows no dollars while today\'s rate is unknown, even with a stored one', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [trip('44444444-4444-4444-8444-444444444444', 520)]));
    await renderScreen(TripsScreen);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    expect(screenText()).not.toContain('≈');
  });
});
