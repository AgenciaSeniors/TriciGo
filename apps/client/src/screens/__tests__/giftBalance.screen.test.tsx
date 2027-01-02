// ============================================================
// Rider gift screen (app/wallet/gift.tsx) and the balance it gives from (TG-111).
//
// - With a balance of 0 the rider could look up a friend, type an amount and
//   only then read "Saldo insuficiente". The screen now says at the start that
//   there is nothing to give and offers the wallet's recharge, and the code to
//   receive gifts stays on screen.
// - A failed balance request ended as 0 too ("0 TriciCoin"). Now it says the balance
//   could not be loaded, with a retry, and never the no-balance message.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { getButton, getByText, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import GiftScreen from '../../../app/wallet/gift';

vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));

const RIDER = {
  id: '11111111-1111-4111-8111-111111111111',
  phone: '+5350000001',
  full_name: 'Pasajera Prueba',
  role: 'customer',
  is_active: true,
} as const;

const MY_CODE = 'TRIC1234';

let backend: FakeSupabase;

function walletRow(balance: number) {
  return {
    balance,
    held_balance: 0,
    balance_usd_cents: null,
    held_balance_usd_cents: null,
    migration_rate: null,
    migration_bonus_pct: null,
    anchor_usd_cents: null,
  };
}

function serverError(): Response {
  return json({ code: '57014', message: 'canceling statement due to statement timeout' }, { status: 500 });
}

function balanceReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/wallet_accounts'));
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json(MY_CODE));
  useAuthStore.getState().setUser(RIDER as never);
  await backend.signIn(RIDER);
});

const FIND = () => tr('gift.find_recipient');
const NO_BALANCE = () => tr('gift.no_balance_title');
const LOAD_ERROR = () => tr('gift.balance_load_error');

describe('rider gift: no balance to give', () => {
  it('says so at the start, offers the recharge and keeps the code to receive', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(0)]));
    await renderScreen(GiftScreen);

    await waitFor(() => getByText(NO_BALANCE()));
    expect(screenText()).toContain(tr('gift.no_balance_desc'));
    expect(screenText()).not.toContain(FIND());
    expect(screenText()).not.toContain(LOAD_ERROR());
    expect(screenText()).toContain(MY_CODE);
    expect(queryAllButtons(tr('gift.share_my_code'))).toHaveLength(1);

    await press(getButton(tr('wallet.recharge_cta')));
    expect(router.push).toHaveBeenCalledWith('/(tabs)/wallet');
  });

  it('a rider with no wallet yet has nothing to give either', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, []));
    await renderScreen(GiftScreen);

    await waitFor(() => getByText(NO_BALANCE()));
    expect(screenText()).not.toContain(FIND());
  });

  it('with balance the gift flow starts as before', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [walletRow(1500)]));
    await renderScreen(GiftScreen);

    await waitFor(() => getByText(FIND()));
    expect(screenText()).toContain('1,500 TriciCoin');
    expect(screenText()).not.toContain(NO_BALANCE());
    expect(screenText()).not.toContain(LOAD_ERROR());
  });
});

describe('rider gift: the balance could not be loaded', () => {
  it('says it could not load, not that there is no balance, and retries', async () => {
    let fail = true;
    backend.onPath('/rest/v1/wallet_accounts', (req) => (fail ? serverError() : restRowsResponse(req, [walletRow(800)])));
    await renderScreen(GiftScreen);

    await waitFor(() => getByText(LOAD_ERROR()));
    expect(screenText()).not.toContain(NO_BALANCE());
    expect(screenText()).not.toContain('0 TriciCoin');
    expect(screenText()).not.toContain(FIND());
    // Receiving does not depend on the balance.
    expect(screenText()).toContain(MY_CODE);

    fail = false;
    await press(getButton(tr('retry')));

    await waitFor(() => getByText(FIND()));
    expect(balanceReads()).toHaveLength(2);
    expect(screenText()).toContain('800 TriciCoin');
    expect(screenText()).not.toContain(LOAD_ERROR());
  });

  it('a retry that fails again keeps the error, never the no-balance message', async () => {
    backend.onPath('/rest/v1/wallet_accounts', () => serverError());
    await renderScreen(GiftScreen);
    await waitFor(() => getByText(LOAD_ERROR()));

    await press(getButton(tr('retry')));

    await waitFor(() => expect(balanceReads()).toHaveLength(2));
    await waitFor(() => getByText(LOAD_ERROR()));
    expect(screenText()).not.toContain(NO_BALANCE());
  });
});
