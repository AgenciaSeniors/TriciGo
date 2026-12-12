// ============================================================
// Regalar: an unknown balance is never shown as 0 (TG-73).
//
// The screen used to swallow a failed load and show "Tu saldo 0" with the code
// as "...". Opened from a deep link it can also load before there is a session:
// RLS then hides the wallet row, and "no row" reads as 0 without any error.
// ============================================================

import { act } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { refocusScreens, setSearchParams } from '@tricigo/screen-test/expo-router';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { formatCUP } from '@tricigo/utils';
import { router } from 'expo-router';

// The camera and the QR drawing are native.
vi.mock('@/components/GiftQrScanner', () => ({ GiftQrScanner: () => null }));

import GiftScreen from '../../../app/wallet/gift';
import { useAuthStore } from '@/stores/auth.store';

const USER = '00000000-0000-4000-8000-00000000d001';
const FRIEND = '00000000-0000-4000-8000-00000000d002';
const RETRY = /^Reintentar$/;
let backend: FakeSupabase;

const boom = () => json({ message: 'boom' }, { status: 500 });

function answerAll(balance = 14805) {
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance, held_balance: 0 }]));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('QAMOTO73'));
}

async function pickFriend() {
  await waitFor(() => expect(screenText()).toContain('Ana Friend'));
  await typeInto(getField('0'), '100');
}

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([{ id: FRIEND, full_name: 'Ana Friend' }]));
  useAuthStore.setState({ user: { id: USER } as never });
});

afterEach(() => vi.restoreAllMocks());

describe('driver Regalar', { timeout: 30_000 }, () => {
  it.each(['focus', 'foreground'] as const)('B1 refreshes a zero gift balance after recharge on %s', async (returnPath) => {
    let onState: (state: AppStateStatus) => void = () => {};
    if (returnPath === 'foreground') {
      vi.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
        onState = listener;
        return { remove: vi.fn() };
      });
    }
    await backend.signIn({ id: USER });
    answerAll(0);
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(tr('gift.no_balance_title')), 2000);
    await press(getButton(tr('wallet.recharge_cta')));
    expect(router.push).toHaveBeenCalledWith('/wallet/recharge');

    answerAll(1500);
    await act(async () => {
      if (returnPath === 'focus') refocusScreens();
      else { onState('background'); onState('active'); }
    });
    await waitFor(() => expect(screenText()).toContain('1,500 CUP'), 2000);
    expect(screenText()).toContain(tr('gift.find_recipient'));
    expect(screenText()).not.toContain(tr('gift.no_balance_title'));
    expect(backend.requests.filter((r) => r.path.includes('wallet_accounts'))).toHaveLength(2);
  });

  it('B1 a failed focus refresh keeps the known zero with an error, then recovers', async () => {
    await backend.signIn({ id: USER });
    answerAll(0);
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(tr('gift.no_balance_title')), 2000);

    backend.onPath('/rest/v1/wallet_accounts', boom);
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).toContain(tr('gift.balance_last_known')), 2000);
    expect(screenText()).toContain(tr('gift.no_balance_title'));
    expect(screenText()).not.toContain(tr('gift.balance_load_error'));

    answerAll(1500);
    await act(async () => refocusScreens());
    await waitFor(() => expect(screenText()).toContain(tr('gift.find_recipient')), 2000);
    expect(screenText()).not.toContain(tr('gift.balance_last_known'));
  });

  it('shows the real balance and the code, and reads the tricicoin wallet', async () => {
    await backend.signIn({ id: USER });
    answerAll();
    setSearchParams({ code: 'FRIEND01' });
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(14805)));
    expect(screenText()).toContain('QAMOTO73');
    expect(queryAllButtons(RETRY)).toHaveLength(0);
    expect(backend.requests.find((r) => r.path.includes('wallet_accounts'))!.path).toContain('account_type=eq.tricicoin');
    await pickFriend();
    expect(isDisabled(getButton(tr('gift.send')))).toBe(false);
  });

  it('a failed balance shows an error and a retry, never 0, and nothing can be sent', async () => {
    await backend.signIn({ id: USER });
    answerAll();
    backend.onPath('/rest/v1/wallet_accounts', boom);
    setSearchParams({ code: 'FRIEND01' });
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(tr('gift.balance_load_error')));
    expect(screenText()).not.toContain(formatCUP(0));
    // The code loads on its own.
    expect(screenText()).toContain('QAMOTO73');
    await pickFriend();
    expect(isDisabled(getButton(tr('gift.send')))).toBe(true);
    expect(screenText()).not.toContain(tr('gift.insufficient'));

    answerAll();
    await press(getButton(RETRY));
    await waitFor(() => expect(screenText()).toContain(formatCUP(14805)));
    expect(screenText()).not.toContain(tr('gift.balance_load_error'));
    expect(isDisabled(getButton(tr('gift.send')))).toBe(false);
  });

  it('a failed code shows an error and a retry, not "..."', async () => {
    await backend.signIn({ id: USER });
    answerAll();
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', boom);
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(tr('gift.code_load_error')));
    expect(screenText()).toContain(formatCUP(14805));
    expect(screenText()).not.toContain('...');
    answerAll();
    await press(getButton(RETRY));
    await waitFor(() => expect(screenText()).toContain('QAMOTO73'));
  });

  it('a balance that could not be refreshed says so, and can be retried', async () => {
    await backend.signIn({ id: USER });
    answerAll();
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', boom);
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(14805)));
    expect(screenText()).not.toContain(tr('gift.balance_last_known'));

    // "Reintentar" for the code reads both again, and now the balance fails.
    answerAll();
    backend.onPath('/rest/v1/wallet_accounts', boom);
    await press(getButton(RETRY));
    await waitFor(() => expect(screenText()).toContain(tr('gift.balance_last_known')));
    expect(screenText()).toContain(formatCUP(14805));

    answerAll(9000);
    await press(getButton(RETRY));
    await waitFor(() => expect(screenText()).toContain(formatCUP(9000)));
    expect(screenText()).not.toContain(tr('gift.balance_last_known'));
  });

  it('without a session, the hidden wallet row is an error and not a balance of 0', async () => {
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(tr('gift.balance_load_error')));
    expect(screenText()).not.toContain(formatCUP(0));

    await backend.signIn({ id: USER });
    answerAll();
    await press(queryAllButtons(RETRY)[0]!);
    await waitFor(() => expect(screenText()).toContain(formatCUP(14805)));
  });

  it('while it loads, it shows neither 0 nor an error', async () => {
    await backend.signIn({ id: USER });
    answerAll();
    backend.onPath('/rest/v1/wallet_accounts', () => new Promise<Response>(() => {}));
    await renderScreen(GiftScreen);
    expect(screenText()).toContain(tr('gift.your_balance'));
    expect(screenText()).not.toContain(formatCUP(0));
    expect(screenText()).not.toContain(tr('gift.balance_load_error'));
  });

  it('a real balance of 0 explains why there is nothing to give and keeps the receiving code', async () => {
    await backend.signIn({ id: USER });
    answerAll(0);
    setSearchParams({ code: 'FRIEND01' });
    await renderScreen(GiftScreen);
    await waitFor(() => expect(screenText()).toContain(formatCUP(0)));
    expect(screenText()).toContain('No tienes saldo para regalar');
    expect(screenText()).toContain(tr('gift.no_balance_desc'));
    expect(screenText()).toContain('QAMOTO73');
    expect(screenText()).not.toContain(tr('gift.find_recipient'));
    expect(screenText()).not.toContain('Ana Friend');
    expect(queryAllButtons(tr('gift.send'))).toHaveLength(0);
    expect(queryAllButtons(tr('gift.share_my_code'))).toHaveLength(1);
    await press(getButton(tr('wallet.recharge_cta')));
    expect(router.push).toHaveBeenCalledWith('/wallet/recharge');
  });
});
