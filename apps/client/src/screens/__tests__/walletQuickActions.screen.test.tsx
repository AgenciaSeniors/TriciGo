// TG-104 R1-01: Screen's side margin went from 16 to 20 pt, and the wallet still
// sized Recargar and Regalar as (window − 32) / 2 each, in a row that clips its
// overflow. At 360 pt the two added up to 328 pt for 320, and «Regalar» lost 8 pt.
// Each action has to take half of the row it is in, whatever the phone's width.
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { rowFit } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const RIDER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = '22222222-2222-4222-8222-222222222222';
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([]));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [
    { id: ACCOUNT, user_id: RIDER, account_type: 'customer_cash', balance: 2500, held_balance: 0 },
  ]));
  useAuthStore.setState({ user: { id: RIDER } as never });
  await backend.signIn({ id: RIDER });
});
afterEach(() => vi.restoreAllMocks());

describe.each([47, 59])('rider wallet quick actions with a %i pt top inset', (top) => {
  it.each([320, 360, 390])('at %i pt each action is half of the row and none is cut', async (width) => {
    setSafeAreaInsets({ top, bottom: 34 });
    const realGet = Dimensions.get.bind(Dimensions);
    vi.spyOn(Dimensions, 'get').mockImplementation((dim) => ({ ...realGet(dim), width }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('2,500 TriciCoin'), 3000);

    const gift = getButton('Regalar');
    const row = gift.parentElement as HTMLElement;
    expect(row.contains(getButton('Recargar'))).toBe(true);
    const { available, widths } = rowFit(row, width);
    expect(widths).toHaveLength(2);
    expect(widths[0]).toBeCloseTo(available / 2, 5);
    expect(widths[1]).toBeCloseTo(available / 2, 5);
    expect(widths[0]! + widths[1]!).toBeLessThanOrEqual(available + 0.001);
  });
});
