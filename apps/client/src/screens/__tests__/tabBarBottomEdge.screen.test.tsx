import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getByText, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { screenSafeAreaPadding, scrollViewHolding } from '@tricigo/screen-test/layout';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import RidesScreen from '../../../app/(tabs)/rides';
import WalletScreen from '../../../app/(tabs)/wallet';
import ProfileScreen from '../../../app/(tabs)/profile';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', phone: '+5350000001', is_active: true };
const ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const CREATED_AT = '2026-12-01T10:00:00Z';
const RIDES = Array.from({ length: 8 }, (_, i) => ({
  id: `ride-${i}`, status: 'completed', created_at: CREATED_AT, completed_at: CREATED_AT,
  pickup_address: `Recogida ${i}`, dropoff_address: `Destino ${i}`, payment_method: 'cash',
  final_fare_cup: 1500, estimated_fare_cup: 1500, service_type: 'triciclo_basico',
}));
const TRANSACTIONS = Array.from({ length: 8 }, (_, i) => ({
  account_id: ACCOUNT_ID, account_type: 'customer_cash', transaction_id: `txn-${i}`, created_at: CREATED_AT,
  txn_type: 'transfer_out', txn_status: 'posted', reference_category: 'wallet_transfer', kind: 'gift', net_amount: 100, leg_amounts: [100],
  ride_id: null, payment_intent_id: null, gift_note: `Movimiento ${i}`, gift_reversed: false, has_more: false,
}));

beforeEach(async () => {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, req.path.includes('is_scheduled=eq.true') ? [] : RIDES));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT_ID));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{
    id: ACCOUNT_ID, user_id: RIDER.id, account_type: 'customer_cash', balance: 800, held_balance: 0,
  }]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json(TRANSACTIONS));
  useAuthStore.getState().setUser(RIDER as never);
  useRideStore.setState({ flowStep: 'idle' });
  await backend.signIn(RIDER);
});

describe.each([34, 48])('rider tabs with bottom inset %i', { timeout: 30_000 }, (bottom) => {
  beforeEach(() => setSafeAreaInsets({ top: 59, bottom }));

  for (const [name, Screen, lastLabel] of [
    ['rides', RidesScreen, 'Recogida 7'],
    ['wallet', WalletScreen, 'Movimiento 7'],
  ] as const) {
    it.each(['idle', 'active', 'searching'] as const)(`${name}: %s leaves the bottom edge to its bar`, async (flowStep) => {
      useRideStore.setState({ flowStep });
      await renderScreen(Screen);
      await waitFor(() => getByText(lastLabel));
      const scroll = scrollViewHolding(lastLabel);
      const safeArea = document.querySelector('[data-testid="safe-area-view"]')!;
      expect(safeArea.contains(scroll)).toBe(true);
      // These tabs keep their bar during a ride too (TG-90): it is the one over the home indicator,
      // and a second gap under the list would leave a stripe above the bar.
      expect(screenSafeAreaPadding().bottom).toBe(0);
      for (const step of ['active', 'selecting'] as const) {
        await act(async () => useRideStore.setState({ flowStep: step }));
        expect(screenSafeAreaPadding().bottom).toBe(0);
      }
    });
  }

  it.each([false, true])('profile (loading: %s) leaves the bottom edge to its bar, ride or not', async (isLoading) => {
    useAuthStore.setState({ isLoading });
    await renderScreen(ProfileScreen);
    expect(screenSafeAreaPadding().bottom).toBe(0);
    for (const flowStep of ['active', 'searching', 'selecting'] as const) {
      await act(async () => useRideStore.setState({ flowStep }));
      expect(screenSafeAreaPadding().bottom).toBe(0);
    }
  });
});
