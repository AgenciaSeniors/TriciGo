// TG-104 R1-01: Screen's side margin went from 16 to 20 pt, but the Credit tab
// kept its own 16 pt inside it (36 pt in all) and still sized Recargar and
// Regalar as (window − 32) / 2 each, in a row that clips its overflow. At 360 pt
// the two added up to 328 pt for 288, and «Regalar» lost 40 pt. One 20 pt margin,
// and each action half of the row it is in.
import { Dimensions } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { rowFit, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const ACCOUNT = 'ac000000-0000-4000-8000-000000000001';
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_wallet_summary', () =>
    json([{ available_balance: 5371, held_balance: 0, total_earned: 6446, total_spent: 1075, currency: 'TRC', account_id: ACCOUNT }]));
  backend.onPath('/rest/v1/rpc/get_my_wallet_transactions', () => json([]));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 5371, held_balance: 0 }]));
  await backend.signIn({ id: DRIVER });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
});
afterEach(() => vi.restoreAllMocks());

describe.each([47, 59])('driver Credit tab quick actions with a %i pt top inset', (top) => {
  it.each([320, 360, 390])('at %i pt each action is half of a row on the 20 pt margin', async (width) => {
    setSafeAreaInsets({ top, bottom: 34 });
    const realGet = Dimensions.get.bind(Dimensions);
    vi.spyOn(Dimensions, 'get').mockImplementation((dim) => ({ ...realGet(dim), width }));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Regalar'), 3000);

    const row = getButton('Regalar').parentElement as HTMLElement;
    expect(row.contains(getButton('Recargar saldo'))).toBe(true);
    expect(sideMargin(row)).toBe(20);
    const { available, widths } = rowFit(row, width);
    expect(available).toBe(width - 40);
    expect(widths[0]).toBeCloseTo(available / 2, 5);
    expect(widths[1]).toBeCloseTo(available / 2, 5);
    // The title above the actions starts on the same 20 pt margin.
    expect(sideMargin(getByText('TriciCoin'))).toBe(20);
  });
});
