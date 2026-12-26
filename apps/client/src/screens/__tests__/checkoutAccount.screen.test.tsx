// ============================================================
// The payment window belongs to the account that opened it (TG-493). When another one signs in, it goes away at once, also
// if it was still being prepared, and nothing of that payment is said to the new account. The payment itself goes on in
// the server. The checkout is the real one: only the native proxy, the web view and the server are not.
// The driver app has the same NetopiaCheckout.tsx, byte by byte (scripts/check-netopia-checkout-sync.mjs).
// ============================================================
import { act, createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import * as WebBrowser from 'expo-web-browser';
import { flush, getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';

const proxy = vi.hoisted(() => ({ setProxyOverride: vi.fn(), clearProxyOverride: vi.fn() }));
vi.mock('../../../modules/webview-proxy', () => ({ default: proxy }));
vi.mock('react-native-webview', () => ({ WebView: ({ source }: { source: { uri: string } }) => createElement('div', { 'data-page': source.uri }) }));

import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const [USER, OTHER, INTENT] = ['11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', '33333333-3333-4333-8333-333333333333'];
const PAGE = 'https://checkout.example/pay';
const wallet = (user: string, balance: number) => ({
  id: '22222222-2222-4222-8222-222222222222', user_id: user, account_type: 'customer_cash', balance, held_balance: 0,
  balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
});
const signIn = (id: string) => useAuthStore.getState().setUser({ id, phone: '+5350000001', full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never);
const pages = () => Array.from(document.querySelectorAll('[data-page]')).map((page) => page.getAttribute('data-page'));

let backend: FakeSupabase;
let shown: ReturnType<typeof wallet>;
let config: { key: string; value: unknown }[];

const change = async () => {
  shown = wallet(OTHER, 734);
  await act(async () => { await backend.signIn({ id: OTHER, phone: '+5350000001' }); signIn(OTHER); });
};
/** What the new account sees: its balance, no payment, and not a word about it. */
const theirs = async () => {
  await waitFor(() => expect(screenText()).toMatch(/734 TriciCoin/));
  await flush();
  expect(pages()).toEqual([]);
  expect(vi.mocked(Toast.show)).not.toHaveBeenCalled();
  expect(backend.requests.filter((r) => r.path.includes('/payment_intents'))).toEqual([]);
};

beforeEach(async () => {
  setOnlineStatus(true);
  setSearchParams({});
  exchangeRateService.invalidateCache();
  proxy.setProxyOverride.mockReset().mockResolvedValue(true);
  proxy.clearProxyOverride.mockReset().mockResolvedValue(true);
  shown = wallet(USER, 100);
  config = [{ key: 'netopia_proxy_enabled', value: 'true' }, { key: 'netopia_proxy_host', value: 'proxy.example' }, { key: 'netopia_proxy_port', value: '13128' }];
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(shown.id));
  backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => json(0));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [shown]));
  backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, config));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
  backend.onFunction('mint-netopia-proxy-credential', () => json({ host: 'proxy.example', port: 13128, username: 'u', password: 'p', expiresAt: 0 }));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: true, intentId: INTENT, redirectUrl: PAGE, amountCupCredited: 10000 }));
  await backend.signIn({ id: USER, phone: '+5350000001' });
  signIn(USER);
});

const pays = async () => {
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
  await press(getButton('Recargar'));
  await press(getButton('Pagar con tarjeta'));
};

describe('another account signs in with a payment open', { timeout: 30_000 }, () => {
  it('the page of the payment goes away', async () => {
    await pays();
    await waitFor(() => expect(pages()).toEqual([PAGE]));
    await change();
    expect(pages()).toEqual([]);
    await theirs();
    expect(proxy.clearProxyOverride).toHaveBeenCalled();
  });

  it('and does not open if it was still being prepared', async () => {
    let ready!: (value: boolean) => void;
    proxy.setProxyOverride.mockImplementationOnce(() => new Promise((resolve) => { ready = resolve; }));
    await pays();
    await waitFor(() => expect(ready).toBeTypeOf('function'));
    await change();
    proxy.clearProxyOverride.mockClear();
    await act(async () => ready(true));
    await theirs();
    expect(proxy.clearProxyOverride).toHaveBeenCalled();
  });

  it('nor in the browser, when the proxy of the first one fails after the change', async () => {
    let fail!: (reason: Error) => void;
    proxy.setProxyOverride.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
    await pays();
    await waitFor(() => expect(fail).toBeTypeOf('function'));
    await change();
    await act(async () => fail(new Error('x')));
    await theirs();
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
  });

  it('and the browser is closed, when it was there', async () => {
    config = [{ key: 'netopia_proxy_enabled', value: 'false' }];
    let close!: () => void;
    vi.mocked(WebBrowser.openAuthSessionAsync).mockImplementationOnce(() => new Promise((resolve) => { close = () => resolve({ type: WebBrowser.WebBrowserResultType.CANCEL }); }));
    await pays();
    await waitFor(() => expect(close).toBeTypeOf('function'));
    await change();
    expect(WebBrowser.dismissAuthSession).toHaveBeenCalledTimes(1);
    await act(async () => close());
    await theirs();
  });

  it('the new account can pay', async () => {
    await pays();
    await waitFor(() => expect(pages()).toEqual([PAGE]));
    await change();
    await theirs();
    backend.onFunction('create-netopia-payment-intent', () => json({ ok: true, intentId: INTENT, redirectUrl: `${PAGE}/2`, amountCupCredited: 10000 }));
    await press(getButton('Recargar'));
    // useDebouncePress takes one press a second.
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(pages()).toEqual([`${PAGE}/2`]));
  });
});

it('the payment of who is still there stays open when their data is read again', async () => {
  await pays();
  await waitFor(() => expect(pages()).toEqual([PAGE]));
  await act(async () => signIn(USER));
  expect(pages()).toEqual([PAGE]);
}, 30_000);
