import { act } from 'react';
import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import RidesScreen from '../../../app/(tabs)/rides';
import RideDetailScreen from '../../../app/ride/[id]';
import HomeScreen from '../../../app/(tabs)/index';

vi.mock('@/components/RideMapView', () => ({ RideMapView: () => null }));
vi.mock('@/components/WebMapView', () => ({ WebMapView: () => null }));
vi.mock('@/components/WebAddressInput', () => ({
  WebAddressInput: ({ placeholder, onSelect }: { placeholder: string; onSelect: (r: unknown) => void }) => {
    const field = placeholder.split(' ')[0];
    return <button onClick={() => onSelect(field === 'Origen'
      ? { address: 'Capitolio', latitude: 23.1352, longitude: -82.3597 }
      : { address: 'Hotel Nacional', latitude: 23.1436, longitude: -82.3815 })}>{`elegir ${field}`}</button>;
  },
}));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Rider Test', phone: '+5350000100', role: 'customer' };
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
const RIDE_ID = '33333333-3333-4333-8333-333333333333';
const initialOS = Platform.OS;
const account = { id: ACCOUNT, user_id: RIDER.id, account_type: 'customer_cash', balance: 2251, held_balance: 0,
  balance_usd_cents: 0, held_balance_usd_cents: 0, migration_rate: null, anchor_usd_cents: null, unbacked_cup: 2251 };
const movement = { account_id: ACCOUNT, account_type: 'customer_cash', transaction_id: 'payment', created_at: new Date().toISOString(),
  txn_type: 'ride_payment', txn_status: 'posted', reference_category: 'ride', kind: 'ride', net_amount: -2463, leg_amounts: [-2463],
  ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null, has_more: false };
const ride = { id: RIDE_ID, customer_id: RIDER.id, status: 'completed', service_type: 'triciclo_basico', payment_method: 'cash',
  ride_mode: 'passenger', pickup_address: 'Origen de prueba', dropoff_address: 'Destino de prueba', driver_id: null,
  pickup_location: 'POINT(-82.3599 23.1352)', dropoff_location: 'POINT(-82.3964 23.1375)',
  estimated_fare_cup: 1000, final_fare_cup: 1000, final_fare_trc: 1000, tip_amount: 40,
  estimated_distance_m: 3000, estimated_duration_s: 600, created_at: new Date().toISOString(), completed_at: new Date().toISOString() };
let backend: FakeSupabase;

beforeEach(async () => {
  (Platform as { OS: string }).OS = 'ios';
  setOnlineStatus(true);
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([movement]));
  backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
  backend.onPath('/rest/v1/platform_config', () => json({ message: 'unavailable' }, { status: 503 }));
  await AsyncStorage.setItem('@tricigo/wallet_v2_banner_dismissed', '1');
  await AsyncStorage.setItem('@tricigo/onboarding_completed', 'true');
  await AsyncStorage.setItem(`@tricigo/last_service:${RIDER.id}`, 'triciclo_basico');
  useRideStore.getState().resetAll();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});
afterEach(() => { (Platform as { OS: string }).OS = initialOS; vi.restoreAllMocks(); });

describe('TG-167 rider wallet optional conversions', () => {
  it.each(['ios', 'web'])('keeps balance and movements with no rate on %s', async (os) => {
    (Platform as { OS: string }).OS = os;
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('2,463 TriciCoin'));
    expect(screenText()).toContain('2,251 TriciCoin');
    expect(screenText()).not.toContain('≈');
  });

  // TG-102: one rate per screen. The wallet's stamped migration rate (600 here) priced the
  // movements while the balance used today's rate (970): two dollars on one screen.
  it.each(['ios', 'web'])('prices the balance and the movements at the same rate on %s', async (os) => {
    (Platform as { OS: string }).OS = os;
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...account, migration_rate: 600 }]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('≈ -$2.54'));
    // The web wallet shows no dollar line under the balance.
    if (os === 'ios') expect(screenText()).toContain('≈ $2.32');
    expect(screenText()).not.toContain('$4.11');
  });

  // TG-102 R1-01: the CUP balance is the source of truth. balance_usd_cents is computed by the
  // 00285 trigger at the wallet's migration_rate (1,800 / 600 = $3.00); converting it back at
  // today's rate showed 2,910 CUP for a 1,800 CUP balance.
  const migrated = { ...account, balance: 1800, held_balance: 600, migration_rate: 600,
    balance_usd_cents: 300, held_balance_usd_cents: 100, unbacked_cup: 1800 };
  it('shows the CUP balance and values it and the held part at today\'s rate', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [migrated]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('≈ $1.86'));
    expect(screenText()).toContain('1,800 TriciCoin');
    expect(screenText()).toContain('600 TriciCoin');
    expect(screenText()).toContain('≈ $0.62');
    expect(screenText()).not.toContain('2,910');
    expect(screenText()).not.toContain('$3.00');
    expect(screenText()).not.toContain('$1.00');
  });

  it('keeps the CUP balance and the held part visible with no rate', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [migrated]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('1,800 TriciCoin'));
    expect(screenText()).toContain('600 TriciCoin');
    expect(screenText()).not.toContain('$');
  });

  it('loads CUP while FX is pending, then recovers on refresh and keeps the last confirmed display', async () => {
    const releases: Array<(r: Response) => void> = [];
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => releases.push(resolve)));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('2,463 TriciCoin'));
    expect(screenText()).not.toContain('≈');
    await act(async () => releases.forEach((resolve) => resolve(json(null))));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).toContain('≈ -$2.54'));
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', () => json(null));
    await act(async () => refocusScreens());
    expect(screenText()).toContain('≈ -$2.54');
  });

  it.each(['ios', 'web'])('ignores a rate reply from the previous account on %s', async (os) => {
    (Platform as { OS: string }).OS = os;
    const releases: Array<(r: Response) => void> = [];
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => releases.push(resolve)));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(releases.length).toBeGreaterThan(0));
    const olderCount = releases.length;
    await act(async () => useAuthStore.getState().setUser({ ...RIDER, id: '55555555-5555-4555-8555-555555555555' } as never));
    await waitFor(() => expect(releases.length).toBeGreaterThan(olderCount));
    await act(async () => releases.slice(olderCount).forEach((resolve) => resolve(json({ usd_cup_rate: 970 }))));
    await waitFor(() => expect(screenText()).toContain('≈ -$2.54'));
    await act(async () => releases.slice(0, olderCount).forEach((resolve) => resolve(json({ usd_cup_rate: 520 }))));
    expect(screenText()).toContain('≈ -$2.54');
    expect(screenText()).not.toContain('$4.74');
  });

  it('keeps the CUP balance and omits the dollars and recharge credit while FX is unknown', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...account, balance_usd_cents: 300 }]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('2,251 TriciCoin'));
    expect(screenText()).not.toContain('3.00');
    await press(getButton('Recargar'));
    await waitFor(() => expect(screenText()).toContain('Pagas $'));
    expect(screenText()).not.toContain('Acreditas');
    expect(screenText()).not.toContain('CUP/USD');
  });
});

describe('TG-167 historical rates belong to the ride', () => {
  beforeEach(() => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
  });
  // TG-102: one rate per screen. Each row used its ride's stored rate, so the list showed
  // several rates at once (980, 970...). Every row now uses the screen's one read of today's rate.
  it('the list keeps both charged totals and converts every row at the same rate', async () => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { ...ride, exchange_rate_usd_cup: null }, { ...ride, id: '44444444-4444-4444-8444-444444444444', exchange_rate_usd_cup: 520 },
    ]));
    await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain('Origen de prueba'));
    expect(screenText().match(/1,040 CUP/g)).toHaveLength(2);
    await waitFor(() => expect(screenText().match(/≈ \$1\.07/g)).toHaveLength(2));
    expect(screenText()).not.toContain('$2.00');
  });

  // TG-102 R1-02: the list follows the app's rule (booking, active ride, completion, the driver's
  // summary): a ride paid with TriciCoin in TriciCoin, any other in CUP. The number comes from the CUP
  // field: a legacy ride (before 00379) holds USD cents in final_fare_trc (466), which the list printed
  // as "466 TriciCoin". A current ride holds the CUP number in both fields (R1-05): same total.
  it.each(['ios', 'web'])('a ride paid with TriciCoin shows its total and tip in TriciCoin, legacy or current, on %s', async (os) => {
    (Platform as { OS: string }).OS = os;
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { ...ride, payment_method: 'tricicoin', estimated_fare_cup: 4568, final_fare_cup: 4568, final_fare_trc: 466 },
      { ...ride, id: '44444444-4444-4444-8444-444444444444', payment_method: 'tricicoin',
        estimated_fare_cup: 4568, final_fare_cup: 4568, final_fare_trc: 4568 },
    ]));
    await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText().match(/4,608 TriciCoin/g)).toHaveLength(2));
    expect(screenText().match(/\+40 TriciCoin/g)).toHaveLength(2);
    expect(screenText()).not.toMatch(/\d CUP|506 TriciCoin/);
  });

  it.each(['cash', 'mixed'])('a %s ride keeps CUP in the list', async (method) => {
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [
      { ...ride, payment_method: method, estimated_fare_cup: 4568, final_fare_cup: 4568, final_fare_trc: 4568 },
    ]));
    await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain('4,608 CUP'));
    expect(screenText()).toContain('+40 CUP');
    expect(screenText()).not.toMatch(/\d TriciCoin/);
  });

  // TG-102 R1-03: "Reintentar" read the rides again but not the rate, so the dollars stayed away
  // until the screen regained focus.
  it('"Reintentar" reads today\'s rate again with the rides', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/rides', () => json({ message: 'unavailable' }, { status: 503 }));
    await renderScreen(RidesScreen);
    const retry = await waitFor(() => getButton('Reintentar'));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970 }]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, exchange_rate_usd_cup: null }]));
    await press(retry);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    await waitFor(() => expect(screenText()).toContain('≈ $1.07'));
  });

  it('the list shows no dollars while today\'s rate is unknown, not the stored ones', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'unavailable' }, { status: 503 }));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, exchange_rate_usd_cup: 520 }]));
    await renderScreen(RidesScreen);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    expect(screenText()).not.toContain('≈');
  });
  it.each([null, 0, -970])('detail preserves total with invalid/missing stored rate %s', async (rate) => {
    setSearchParams({ id: RIDE_ID });
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, exchange_rate_usd_cup: rate }]));
    await renderScreen(RideDetailScreen);
    await waitFor(() => expect(screenText()).toContain('1,040 CUP'));
    expect(screenText()).not.toContain('≈');
  });
});

it('TG-167 native quote without FX still books CUP without sending a rate', async () => {
  backend.onPath('/rest/v1/service_type_configs', (req) => restRowsResponse(req, req.path.includes('slug=eq.triciclo_basico')
    ? [{ id: ACCOUNT, slug: 'triciclo_basico', name_es: 'Triciclo', is_active: true, base_fare_cup: 300,
      per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 }] : []));
  backend.onPath('/rest/v1/rides', (req) => req.method === 'POST'
    ? json({ ...(req.body as object), id: RIDE_ID, exchange_rate_usd_cup: null, created_at: new Date().toISOString() }, { status: 201 }) : emptyRestResponse(req));
  await renderScreen(HomeScreen);
  await waitFor(() => getByText('¿A dónde vamos hoy?'));
  await press(getByText('Buscar dirección o lugar…').closest('[role="search"]') as HTMLElement);
  await waitFor(() => getByText('Lugares populares'));
  await press(getByText('Hotel Nacional'));
  await waitFor(() => getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  expect(useRideStore.getState().fareEstimate?.exchange_rate_usd_cup).toBeNull();
  expect(screenText()).not.toContain('~$');
  await press(getButton('Solicitar viaje Triciclo · 1,250 CUP'));
  await waitFor(() => expect(backend.requests.some((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))).toBe(true));
  const body = backend.requests.find((r) => r.method === 'POST' && r.path.startsWith('/rest/v1/rides'))!.body;
  expect(body).toMatchObject({ estimated_fare_cup: 1250 });
  expect(body).not.toHaveProperty('exchange_rate_usd_cup');
});


it('TG-167 Expo web quote without FX keeps CUP and omits the 300 conversion', async () => {
  (Platform as { OS: string }).OS = 'web';
  backend.onPath('/rest/v1/service_type_configs', (req) => {
    const slug = /slug=eq\.([a-z_]+)/.exec(req.path)?.[1];
    return restRowsResponse(req, slug ? [{ id: ACCOUNT, slug, name_es: 'Triciclo', is_active: true,
      base_fare_cup: 300, per_km_rate_cup: 120, per_minute_rate_cup: 10, min_fare_cup: 1250, max_passengers: 4 }] : []);
  });
  await renderScreen(HomeScreen);
  await press(await waitFor(() => getButton('elegir Origen')));
  await press(getButton('elegir Destino'));
  await waitFor(() => expect(screenText()).toContain('1,250 CUP'), 15000);
  expect(screenText()).not.toContain('~$');
  expect(screenText()).toMatch(/Solicitar/);
});


it('TG-167 split totals remain visible without a stored rate', async () => {
  setSearchParams({ id: RIDE_ID });
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{ ...ride, is_split: true, payment_method: 'tricicoin', exchange_rate_usd_cup: null }]));
  backend.onPath('/rest/v1/ride_splits', (req) => restRowsResponse(req, [{
    id: 'split', ride_id: RIDE_ID, user_id: '55555555-5555-4555-8555-555555555555',
    share_pct: 50, amount_trc: 500, payment_status: 'paid', accepted_at: new Date().toISOString(),
  }]));
  await renderScreen(RideDetailScreen);
  await waitFor(() => expect(screenText()).toContain('540 CUP'));
  expect(screenText()).toContain('1,040 CUP');
  expect(screenText()).not.toContain('≈');
  expect(screenText()).not.toContain('~$');
});
