// ============================================================
// A payment belongs to the account that started it, and to the screen (TG-493). When another driver signs in while the
// server still prepares it, or the screen is left, it never opens, and the one who is there now can pay. The checkout is the
// real one: only the native proxy, the web view and the server are not.
// apps/client has the same for the wallet of a rider and of a company (checkoutAccount.screen.test.tsx).
// ============================================================
import { act, createElement } from 'react';
import { Alert } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import * as WebBrowser from 'expo-web-browser';
import { advance, flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

const proxy = vi.hoisted(() => ({ setProxyOverride: vi.fn(), clearProxyOverride: vi.fn() }));
vi.mock('../../../modules/webview-proxy', () => ({ default: proxy }));
type Page = { source: { uri: string }; onNavigationStateChange?: (state: { url: string }) => void };
let page: Page | null = null;
vi.mock('react-native-webview', () => ({ WebView: (props: Page) => { page = props; return createElement('div', { 'data-page': props.source.uri }); } }));

import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';

const [USER, OTHER, INTENT] = ['11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999', '33333333-3333-4333-8333-333333333333'];
const PAGE = 'https://checkout.example/pay';
const pages = () => Array.from(document.querySelectorAll('[data-page]')).map((page) => page.getAttribute('data-page'));
/** Every page of a payment that opened, in the app or in the browser. */
const opened = () => [...pages(), ...vi.mocked(WebBrowser.openAuthSessionAsync).mock.calls.map(([url]) => url)];

let backend: FakeSupabase;
let answers: ((response: Response) => void)[];
const payment = (page: string) => json({ ok: true, intentId: INTENT, redirectUrl: page, amountCupCredited: 10000 });
const signIn = async (id: string) => {
  await backend.signIn({ id, phone: '+5350000001' });
  useAuthStore.getState().setUser({ id, phone: '+5350000001', full_name: 'Luis', role: 'driver', is_active: true } as never);
};
const pays = async () => {
  await typeInto(await waitFor(() => getField('Monto personalizado (USD)')), '50');
  await waitFor(() => getButton('País de la tarjeta: Cuba'));
  await press(getButton('Pagar con tarjeta'));
};

// With the proxy, the page opens inside the app; without it, in the browser.
describe.each([['inside the app', 'true'], ['in the browser', 'false']])('the payment of a driver, %s', { timeout: 30_000 }, (_label, enabled) => {
  beforeEach(async () => {
    proxy.setProxyOverride.mockReset().mockResolvedValue(true);
    proxy.clearProxyOverride.mockReset().mockResolvedValue(true);
    vi.mocked(Alert.alert).mockClear();
    vi.mocked(WebBrowser.openAuthSessionAsync).mockClear();
    answers = [];
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [
      { key: 'netopia_proxy_enabled', value: enabled }, { key: 'netopia_proxy_host', value: 'proxy.example' }, { key: 'netopia_proxy_port', value: '13128' },
    ]));
    backend.onFunction('mint-netopia-proxy-credential', () => json({ host: 'proxy.example', port: 13128, username: 'u', password: 'p', expiresAt: 0 }));
    backend.onFunction('create-netopia-payment-intent', () => new Promise((resolve) => { answers.push(resolve); }));
    await signIn(USER);
  });

  it('opens for who asked for it', async () => {
    await renderScreen(RechargeScreen);
    await pays();
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => answers[0]!(payment(PAGE)));
    await waitFor(() => expect(opened()).toEqual([PAGE]));
  });

  it('does not open for the one who signs in while it is prepared, who can pay', async () => {
    await renderScreen(RechargeScreen);
    await pays();
    await waitFor(() => expect(answers).toHaveLength(1));
    await act(async () => { await signIn(OTHER); });
    await pays();
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[0]!(payment(`${PAGE}/first`)));
    await flush();
    expect(opened()).toEqual([]);
    expect(proxy.setProxyOverride).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show)).not.toHaveBeenCalled();
    expect(vi.mocked(Alert.alert)).not.toHaveBeenCalled();
    expect(backend.requests.filter((r) => r.path.includes('/payment_intents'))).toEqual([]);
    // The first one ended and the second one is still on its way.
    expect(isDisabled(getButton('Pagar con tarjeta'))).toBe(true);
    await act(async () => answers[1]!(payment(`${PAGE}/second`)));
    await waitFor(() => expect(opened()).toEqual([`${PAGE}/second`]));
  });

  it('what was paid and its receipt are not shown to the one who signs in after it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      vi.mocked(WebBrowser.openAuthSessionAsync).mockResolvedValueOnce({ type: 'success', url: 'https://tricigo.com/app/driver/wallet' } as never);
      backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: USER, status: 'completed' }]));
      backend.onPath('/rest/v1/wallet_receipts', (req) => restRowsResponse(req, [{ id: 'r1', payment_intent_id: INTENT, receipt_no: 'TRG-0001', pdf_storage_path: 'a.pdf' }]));
      await renderScreen(RechargeScreen);
      await typeInto(getField('Monto personalizado (USD)'), '50');
      await advance(100);
      await press(getButton('Pagar con tarjeta'));
      await advance(100);
      await act(async () => answers[0]!(json({ ok: true, intentId: INTENT, redirectUrl: PAGE, chargeUsd: 51.5, amountCupCredited: 10000 })));
      await advance(100);
      if (enabled === 'true') await act(async () => { page!.onNavigationStateChange?.({ url: 'https://tricigo.com/app/driver/wallet' }); });
      await advance(3000);
      expect(screenText()).toContain('¡Recarga exitosa!');
      expect(screenText()).toContain('TRG-0001');
      await act(async () => { await signIn(OTHER); });
      expect(screenText()).not.toMatch(/Recarga exitosa|TRG-0001|51\.50/);
      expect(screenText()).toContain('Pagar con tarjeta');
      // Back to the one who paid: it is theirs.
      await act(async () => { await signIn(USER); });
      expect(screenText()).toContain('TRG-0001');
    } finally { vi.useRealTimers(); }
  });

  it('nor once the screen is left', async () => {
    const screen = await renderScreen(RechargeScreen);
    await pays();
    await waitFor(() => expect(answers).toHaveLength(1));
    await screen.unmount();
    await act(async () => answers[0]!(payment(PAGE)));
    await flush();
    expect(opened()).toEqual([]);
    expect(proxy.setProxyOverride).not.toHaveBeenCalled();
    expect(vi.mocked(Toast.show)).not.toHaveBeenCalled();
  });
});
