// ============================================================
// The rider screens the TG-91 / TG-81 branch changed, drawn for real.
//
// TG-81: the currency is "TriciCoin" on every screen that names it (Eduardo,
// 2026-12-08). QA found "Créditos de viaje" on the wallet, "TC" on the
// balance and "TRC" on prices and tips.
// TG-91: a chat message sent without internet stays queued with a clock and
// "En cola", not the tick of a sent message.
// ============================================================
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Platform } from 'react-native';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { useChatStore } from '@/stores/chat.store';
import WalletScreen from '../../../app/(tabs)/wallet';
import SupportScreen from '../../../app/support';
import ChatScreen from '../../../app/chat/[rideId]';
import CorporateProfileScreen from '../../../app/profile/corporate';
import { RideCompleteView } from '@/components/RideCompleteView';

// The card checkout is a native WebView; the wallet screen only needs the hook to exist.
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  level: 'bronce',
  is_active: true,
  email: null,
  avatar_url: null,
} as const;
const RIDE_ID = '33333333-3333-4333-8333-333333333333';

/** Any other name for the currency, as a whole word. */
const OLD_NAMES = /Cr[eé]ditos de viaje|\bTRC\b|\bTC\b/;

let backend: FakeSupabase;

beforeEach(async () => {
  setOnlineStatus(true);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  useRideStore.getState().resetAll();
  useChatStore.getState().reset();
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

describe('TG-81: one name for the currency on the rider screens', () => {
  it('the wallet tab is called TriciCoin', async () => {
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('TriciCoin'));
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  // Cross-review R1-01: the Wallet v2 notice said "1 TriciCoin ≡ 1 USD". 1 TriciCoin = 1 CUP; this wallet shows the
  // dollar value on top and the CUP under it, and the notice now says so.
  it('the wallet migration notice: TriciCoin is one CUP, never one dollar', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) =>
      restRowsResponse(req, [{
        balance: 41500, held_balance: 0, balance_usd_cents: 8300, held_balance_usd_cents: 0,
        migration_rate: 500, migration_bonus_pct: 5, anchor_usd_cents: 8300,
      }]),
    );
    // TG-102: the dollars under the balance are at today's rate; here it is 500 too.
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('¡Nuevo TriciCoin con bono!'));
    expect(screenText()).toContain(
      'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP). Te regalamos un bono del 5% como bienvenida al nuevo modelo.',
    );
    // What the notice describes is what the card shows. TG-102 R1-01: a migrated wallet's card
    // shows the CUP balance in TriciCoin, with its dollars at today's rate under it.
    expect(screenText()).toContain('41,500 TriciCoin');
    expect(screenText()).toContain('≈ $83.00');
    expect(screenText()).not.toMatch(/≈ 41[.,]?500 CUP/);
    expect(screenText()).not.toMatch(/TriciCoin\s*[≡=]\s*1?\s*(?:USD|\$)|1\s*USD\s*[≡=]\s*1?\s*TriciCoin/);
  }, 30000);

  // TG-102 R1-04 (pre-existing): the notice rebuilt the gift from the current dollar balance, which
  // the 00285 trigger recomputes on every movement: "~$3.95" became "~$1.98" after a debit. The data
  // keeps only the percentage granted (migration_bonus_pct), so the notice names that, and nothing
  // the balance moves.
  it('the gift the notice names does not move with the balance', async () => {
    const wallet = (balance: number, usdCents: number) => [{
      balance, held_balance: 0, balance_usd_cents: usdCents, held_balance_usd_cents: 0,
      migration_rate: 500, migration_bonus_pct: 5, anchor_usd_cents: usdCents,
    }];
    let rows = wallet(41500, 8300);
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, rows));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('41,500 TriciCoin'));
    const notice = () => screenText().match(/Te regalamos .*? como bienvenida al nuevo modelo\./)?.[0];
    expect(notice()).toBe('Te regalamos un bono del 5% como bienvenida al nuevo modelo.');

    for (const [balance, usdCents] of [[20750, 4150], [62250, 12450]] as const) {
      rows = wallet(balance, usdCents);
      await act(async () => refocusScreens());
      await waitFor(() => expect(screenText()).toContain(`${balance.toLocaleString('en-US')} TriciCoin`));
      expect(notice()).toBe('Te regalamos un bono del 5% como bienvenida al nuevo modelo.');
    }
    expect(screenText()).not.toMatch(/Te regalamos ~\$/);
  }, 30000);

  // Cross-review R3 (tg91-tg80-rider-offline-v2): the notice said "lo ves en USD y, debajo, cuánto es en CUP" over a card
  // that shows TriciCoin. Two cards do: the Expo web wallet, and the phone's with a migrated wallet worth 0 cents.
  describe('the migration notice over a card in TriciCoin', () => {
    const phone = Platform.OS;
    afterEach(() => { (Platform as { OS: string }).OS = phone; });
    const TRICICOIN_NOTICE = 'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP).';

    it('Expo web: says TriciCoin, not USD with the CUP under it', async () => {
      (Platform as { OS: string }).OS = 'web';
      backend.onPath('/rest/v1/wallet_accounts', (req) =>
        restRowsResponse(req, [{
          balance: 41500, held_balance: 0, balance_usd_cents: 8300, held_balance_usd_cents: 0,
          migration_rate: 500, migration_bonus_pct: 5, anchor_usd_cents: 8300,
        }]),
      );
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain('¡Nuevo TriciCoin con bono!'));
      await waitFor(() => expect(screenText()).toMatch(/41[.,]?500 TriciCoin/));
      expect(screenText()).toContain(`${TRICICOIN_NOTICE} Te regalamos un bono del 5% como bienvenida al nuevo modelo.`);
      expect(screenText()).not.toContain('lo ves en USD');
    }, 30000);

    it('the phone, a migrated wallet at 0: says TriciCoin too', async () => {
      backend.onPath('/rest/v1/wallet_accounts', (req) =>
        restRowsResponse(req, [{
          balance: 0, held_balance: 0, balance_usd_cents: 0, held_balance_usd_cents: 0,
          migration_rate: 500, migration_bonus_pct: 0, anchor_usd_cents: 0,
        }]),
      );
      await renderScreen(WalletScreen);
      await waitFor(() => expect(screenText()).toContain('TriciCoin actualizado'));
      expect(screenText()).toContain('0 TriciCoin');
      expect(screenText()).toContain(TRICICOIN_NOTICE);
      expect(screenText()).not.toContain('lo ves en USD');
    }, 30000);
  });

  it('the company budget and per-ride cap are in TriciCoin', async () => {
    const account = {
      id: '44444444-4444-4444-8444-444444444444', name: 'Empresa Prueba', contact_phone: '+5350000002',
      contact_email: null, tax_id: null, status: 'approved', created_by: RIDER.id, monthly_budget_trc: 50000,
      per_ride_cap_trc: 5000, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
      current_month_spent: 0, approved_at: '2026-12-01T00:00:00Z', suspended_at: null, suspended_reason: null,
      commission_percent: null, is_fleet_owner: false, created_at: '2026-12-01T00:00:00Z',
    };
    // getMyAccounts and getEmployeeRole both read corporate_employees.
    backend.onPath('/rest/v1/corporate_employees', (req) =>
      restRowsResponse(req, [{ corporate_account_id: account.id, role: 'admin', corporate_accounts: account }]),
    );
    await renderScreen(CorporateProfileScreen);
    await press(await waitFor(() => getButton(/pol[ií]ticas/i)));

    await waitFor(() => expect(screenText()).toContain('Presupuesto mensual (TriciCoin)'));
    expect(screenText()).toContain('Tope por viaje (TriciCoin)');
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('a TriciCoin ride ends with the fare and the tip field in TriciCoin', async () => {
    useRideStore.setState({
      activeRide: {
        id: RIDE_ID, customer_id: RIDER.id, driver_id: '55555555-5555-4555-8555-555555555555', status: 'completed',
        service_type: 'triciclo_basico', payment_method: 'tricicoin', ride_mode: 'passenger',
        estimated_fare_cup: 2000, estimated_fare_trc: 2000, final_fare_cup: 2000, final_fare_trc: 2000,
        discount_amount_cup: 0, pickup_address: 'Capitolio', dropoff_address: 'Hotel Nacional',
        created_at: '2026-12-08T12:00:00Z', completed_at: '2026-12-08T12:20:00Z',
      } as never,
      // The rating and the tip need the driver.
      rideWithDriver: {
        id: RIDE_ID, status: 'completed', driver_user_id: '66666666-6666-4666-8666-666666666666',
        driver_name: 'Conductor Prueba', driver_avatar_url: null, driver_rating: 4.9, driver_total_rides: 10,
        vehicle_make: 'Triciclo', vehicle_model: 'Eléctrico', vehicle_color: 'Rojo', vehicle_plate: 'P000000', vehicle_year: 2024,
      } as never,
    });
    await renderScreen(RideCompleteView);
    await waitFor(() => expect(screenText()).toContain('¿Dejar propina?'));
    expect(screenText()).toMatch(/200 TriciCoin/); // the 10 % chip
    await press(await waitFor(() => getButton('Otra cantidad')));

    expect(await waitFor(() => getField('Escribe un monto en TriciCoin'))).toBeTruthy();
    expect(screenText()).toMatch(/2[.,\s]?000 TriciCoin/);
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the support FAQ explains how to buy TriciCoin', async () => {
    await renderScreen(SupportScreen);
    await waitFor(() => expect(screenText()).toContain('¿Cómo compro TriciCoin?'));
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);
});

describe('TG-91: a chat message sent without internet', () => {
  it('stays in the list with a clock and "En cola"', async () => {
    setSearchParams({ rideId: RIDE_ID });
    useRideStore.setState({ activeRide: { id: RIDE_ID, status: 'in_progress', customer_id: RIDER.id } as never });
    await renderScreen(ChatScreen);

    // From now on every request fails like a phone without internet.
    backend.onPath('/', () => {
      throw new TypeError('Network request failed');
    });
    await typeInto(await waitFor(() => getField(/Escribe un mensaje/)) as HTMLInputElement, 'Ya bajo');
    await press(getButton(/Enviar|Send/));

    await waitFor(() => expect(screenText()).toContain('Ya bajo'));
    // The queued bubble draws the clock, not the tick of a sent message (the icon stub names the icon).
    await waitFor(() => expect(document.querySelector('[data-icon="Ionicons:time-outline"]')).not.toBeNull());
    expect(document.querySelector('[data-icon="Ionicons:checkmark"]')).toBeNull();
    expect(useChatStore.getState().messages.some((m) => (m as { _pending?: boolean })._pending)).toBe(true);
  }, 30000);
});
