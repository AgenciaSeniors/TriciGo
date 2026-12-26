// ============================================================
// The payment window belongs to the account that opened it (TG-493). When another one signs in, it goes away at once, also
// if it was still being prepared, and nothing of that payment is said to the new account. Nor does it open once its screen
// is left. The payment itself goes on in the server. The checkout is the real one: only the native proxy, the web view and
// the server are not.
// The driver app has the same NetopiaCheckout.tsx, byte by byte (scripts/check-netopia-checkout-sync.mjs).
// ============================================================
import { act, createElement } from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import * as WebBrowser from 'expo-web-browser';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';

const proxy = vi.hoisted(() => ({ setProxyOverride: vi.fn(), clearProxyOverride: vi.fn() }));
vi.mock('../../../modules/webview-proxy', () => ({ default: proxy }));
type Page = { source: { uri: string }; onNavigationStateChange?: (state: { url: string }) => void; onError?: (event: { nativeEvent: object }) => void };
let page: Page | null = null;
vi.mock('react-native-webview', () => ({ WebView: (props: Page) => { page = props; return createElement('div', { 'data-page': props.source.uri }); } }));

import { useAuthStore } from '@/stores/auth.store';
import { useNetopiaCheckout } from '@/components/NetopiaCheckout';
import CorporateScreen from '../../../app/profile/corporate';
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
  vi.mocked(Alert.alert).mockClear();
  vi.mocked(WebBrowser.openAuthSessionAsync).mockClear();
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
  backend.onFunction('mint-netopia-proxy-credential', () => json({ ok: true, host: 'proxy.example', port: 13128, username: 'u', password: 'p', expiresAt: 0 }));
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

/** The account that is there now pays, on the same screen. */
const paysToo = async () => {
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: true, intentId: INTENT, redirectUrl: `${PAGE}/2`, amountCupCredited: 10000 }));
  await waitFor(() => expect(screenText()).toMatch(/734 TriciCoin/));
  await press(getButton('Recargar'));
  await press(getButton('Pagar con tarjeta'));
  await waitFor(() => expect(pages()).toEqual([`${PAGE}/2`]));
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

  it('what the first payment was still cleaning up does not touch the one of the new account', async () => {
    // The page did not load, the person chose the browser, and the proxy takes its time to go.
    let cleaned!: () => void;
    await pays();
    await waitFor(() => expect(pages()).toEqual([PAGE]));
    proxy.clearProxyOverride.mockImplementationOnce(() => new Promise((resolve) => { cleaned = () => resolve(true); }));
    await act(async () => { page!.onError?.({ nativeEvent: { code: -2, description: 'x' } }); });
    await press(getButton('Abrir en el navegador'));
    await waitFor(() => expect(cleaned).toBeTypeOf('function'));
    await change();
    await paysToo();
    proxy.clearProxyOverride.mockClear();
    await act(async () => cleaned());
    await flush();
    expect(pages()).toEqual([`${PAGE}/2`]);
    expect(WebBrowser.openAuthSessionAsync).not.toHaveBeenCalled();
    // And theirs ends as it should: the page comes back.
    await act(async () => { page!.onNavigationStateChange?.({ url: 'https://tricigo.com/app/client/wallet?intent=1' }); });
    await waitFor(() => expect(pages()).toEqual([]));
    expect(proxy.clearProxyOverride).toHaveBeenCalled();
  });

  it('nor does the proxy that the first one was still setting', async () => {
    let ready!: (value: boolean) => void;
    proxy.setProxyOverride.mockImplementationOnce(() => new Promise((resolve) => { ready = resolve; }));
    await pays();
    await waitFor(() => expect(ready).toBeTypeOf('function'));
    await change();
    await paysToo();
    proxy.clearProxyOverride.mockClear();
    await act(async () => ready(true));
    await flush();
    expect(pages()).toEqual([`${PAGE}/2`]);
    expect(proxy.clearProxyOverride).not.toHaveBeenCalled();
  });

  it('nor goes through the proxy with what the first one had asked for', async () => {
    const mints: ((username: string) => void)[] = [];
    backend.onFunction('mint-netopia-proxy-credential', () => new Promise<Response>((resolve) => {
      mints.push((username) => resolve(json({ ok: true, host: 'proxy.example', port: 13128, username, password: 'p', expiresAt: 0 })));
    }));
    await pays();
    await waitFor(() => expect(mints).toHaveLength(1));
    await change();
    let open!: () => void;
    backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => {
      open = () => resolve(json({ ok: true, intentId: INTENT, redirectUrl: `${PAGE}/2`, amountCupCredited: 10000 }));
    }));
    await waitFor(() => expect(screenText()).toMatch(/734 TriciCoin/));
    await press(getButton('Recargar'));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(mints).toHaveLength(2));
    await waitFor(() => expect(open).toBeTypeOf('function'));
    await act(async () => mints[1]!('theirs'));
    await flush();
    await act(async () => mints[0]!('of the first'));
    await flush();
    await act(async () => open());
    await waitFor(() => expect(pages()).toEqual([`${PAGE}/2`]));
    expect(proxy.setProxyOverride.mock.calls.map((call) => call[2])).toEqual(['theirs']);
  });

  it('the new account can pay, at once', async () => {
    await pays();
    await waitFor(() => expect(pages()).toEqual([PAGE]));
    await change();
    await theirs();
    await paysToo();
  });
});

describe('the screen that asked for the payment is gone', { timeout: 30_000 }, () => {
  let checkout!: ReturnType<typeof useNetopiaCheckout>;
  const Screen = () => {
    checkout = useNetopiaCheckout();
    return checkout.checkoutElement;
  };
  const opens = async () => {
    const screen = await renderScreen(Screen);
    const result: { outcome?: string } = {};
    await act(async () => {
      void checkout.present({ account: USER, url: PAGE, returnUrlBase: 'https://tricigo.com/app/client/wallet', intentId: INTENT }).then((outcome) => { result.outcome = outcome; });
    });
    return { screen, result };
  };

  it('with the page open, the payment is left and whoever asked is told', async () => {
    const { screen, result } = await opens();
    await waitFor(() => expect(pages()).toEqual([PAGE]));
    await screen.unmount();
    await flush();
    expect(result.outcome).toBe('abandoned');
    expect(proxy.clearProxyOverride).toHaveBeenCalled();
  });

  it('and in the browser, that is closed too', async () => {
    config = [{ key: 'netopia_proxy_enabled', value: 'false' }];
    vi.mocked(WebBrowser.dismissAuthSession).mockClear();
    let close!: () => void;
    vi.mocked(WebBrowser.openAuthSessionAsync).mockImplementationOnce(() => new Promise((resolve) => { close = () => resolve({ type: WebBrowser.WebBrowserResultType.CANCEL }); }));
    const { screen, result } = await opens();
    await waitFor(() => expect(close).toBeTypeOf('function'));
    vi.mocked(WebBrowser.dismissAuthSession).mockImplementationOnce(() => close());
    await screen.unmount();
    await flush();
    expect(WebBrowser.dismissAuthSession).toHaveBeenCalledTimes(1);
    expect(result.outcome).toBe('abandoned');
  });
});

it('two presses in a row of the same account ask for one payment', async () => {
  const answers = byHand();
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
  await press(getButton('Recargar'));
  const button = getButton('Pagar con tarjeta');
  await act(async () => { button.click(); button.click(); });
  await waitFor(() => expect(answers).toHaveLength(1));
  await flush();
  expect(answers).toHaveLength(1);
}, 30_000);

it('the payment of who is still there stays open when their data is read again', async () => {
  await pays();
  await waitFor(() => expect(pages()).toEqual([PAGE]));
  await act(async () => signIn(USER));
  expect(pages()).toEqual([PAGE]);
}, 30_000);

/** The answer of the server that opens each payment, given by hand. */
const byHand = () => {
  const answers: ((page: string) => Promise<void>)[] = [];
  backend.onFunction('create-netopia-payment-intent', () => new Promise((resolve) => {
    answers.push((page) => act(async () => resolve(json({ ok: true, intentId: INTENT, redirectUrl: page, amountCupCredited: 10000 }))));
  }));
  return answers;
};
/** Every page of a payment that opened, in the app or in the browser. */
const opened = () => [...pages(), ...vi.mocked(WebBrowser.openAuthSessionAsync).mock.calls.map(([url]) => url)];
const nothing = async () => {
  await flush();
  expect(opened()).toEqual([]);
  expect(proxy.setProxyOverride).not.toHaveBeenCalled();
  expect(vi.mocked(Toast.show)).not.toHaveBeenCalled();
  expect(vi.mocked(Alert.alert)).not.toHaveBeenCalled();
  expect(backend.requests.filter((r) => r.path.includes('/payment_intents'))).toEqual([]);
};

// With the proxy, the page opens inside the app; without it, in the browser.
describe.each([['inside the app', 'true'], ['in the browser', 'false']])('while the server prepares it, %s', { timeout: 30_000 }, (_label, enabled) => {
  beforeEach(() => { config = config.map((row) => (row.key === 'netopia_proxy_enabled' ? { ...row, value: enabled } : row)); });

  it('the wallet: another account signs in', async () => {
    const answers = byHand();
    await pays();
    await waitFor(() => expect(answers).toHaveLength(1));
    await change();
    await answers[0]!(PAGE);
    await nothing();
  });

  it('the wallet: the screen is left', async () => {
    const answers = byHand();
    const screen = await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
    await press(getButton('Recargar'));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(answers).toHaveLength(1));
    await screen.unmount();
    await answers[0]!(PAGE);
    await nothing();
  });

  describe('the recharge of a company', () => {
    const company = (owner: string) => ({
      id: '44444444-4444-4444-8444-444444444444', name: 'Hostal Sol', status: 'approved', created_by: owner, monthly_budget_trc: 0, per_ride_cap_trc: 0,
      current_month_spent: 0, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
    });
    const button = () => getButton(tr('corporate.recharge_btn', { ns: 'rider' }));
    const open = async () => {
      await press(await waitFor(() => getButton(tr('corporate.billing_section', { ns: 'rider' }))));
      await typeInto(await waitFor(() => getField(tr('corporate.recharge_amount_usd', { ns: 'rider' }))), '100');
      await waitFor(() => getButton('País de la tarjeta: Cuba'));
    };
    beforeEach(() => {
      const mine = () => company(useAuthStore.getState().user!.id);
      backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ role: 'admin', corporate_account_id: mine().id, corporate_accounts: mine() }]));
      backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [mine()]));
    });

    it('opens for who asked for it', async () => {
      const answers = byHand();
      await renderScreen(CorporateScreen);
      await open();
      await press(button());
      await waitFor(() => expect(answers).toHaveLength(1));
      await answers[0]!(PAGE);
      await waitFor(() => expect(opened()).toEqual([PAGE]));
    });

    it('another account signs in: it does not open, and that one can pay', async () => {
      const answers = byHand();
      await renderScreen(CorporateScreen);
      await open();
      await press(button());
      await waitFor(() => expect(answers).toHaveLength(1));
      await change();
      await answers[0]!(PAGE);
      await nothing();
      if (!document.querySelector('input')) await open();
      await waitFor(() => expect(isDisabled(button())).toBe(false));
      await press(button());
      await waitFor(() => expect(answers).toHaveLength(2));
      await answers[1]!(`${PAGE}/second`);
      await waitFor(() => expect(opened()).toEqual([`${PAGE}/second`]));
    });

    it('the screen is left', async () => {
      const answers = byHand();
      const screen = await renderScreen(CorporateScreen);
      await open();
      await press(button());
      await waitFor(() => expect(answers).toHaveLength(1));
      await screen.unmount();
      await answers[0]!(PAGE);
      await nothing();
    });
  });
});
