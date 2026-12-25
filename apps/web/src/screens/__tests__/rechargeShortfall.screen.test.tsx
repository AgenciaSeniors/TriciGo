// ============================================================
// Before paying on tricigo.com/wallet, the form says what comes out of the recharge to cover an earlier one that was
// returned after its balance was spent, and what arrives (TG-493). The server opens the payment only
// when that amount was on screen.
// ============================================================
import { type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/wallet',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: null, isAuthenticated: false, isLoading: false }) }));

import WalletPage from '@/app/wallet/page';

const USER = '11111111-1111-4111-8111-111111111111';
const OWED = /De esta recarga se descuentan/;

let backend: FakeSupabase;
let owed: () => Response;
const payments = () => backend.calls('create-netopia-payment-intent');

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.history.replaceState({}, '', '/wallet');
  owed = () => json(0);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  const account = { id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 0, held_balance: 0 };
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(account.id));
  backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => owed());
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
  await backend.signIn({ id: USER, phone: '+5350000001' });
});

describe('a recharge with an earlier one left to cover', { timeout: 30_000 }, () => {
  async function open() {
    await renderScreen(WalletPage);
    await typeInto(await waitFor(() => getField('Monto de recarga en USD')), '50');
  }

  it('says what it covers and what arrives, and pays with that amount', async () => {
    owed = () => json(3000);
    await open();
    await waitFor(() => expect(screenText()).toContain('Te llegan 22,000 TriciCoin.'));
    expect(screenText()).toContain('De esta recarga se descuentan 3,000 TriciCoin: una recarga anterior se devolvió a la tarjeta cuando ya habías usado ese saldo.');
    expect(screenText()).not.toMatch(/para la próxima|Si estás de acuerdo/);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 50, shortfall_cup: 3000 });
  });

  it('says what stays for the next one when the recharge does not cover it all', async () => {
    owed = () => json(30000);
    await open();
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 25,000 TriciCoin'));
    expect(screenText()).toContain('Te llegan 0 TriciCoin.');
    expect(screenText()).toContain('Quedan 5,000 TriciCoin para la próxima.');
  });

  it('says it when the server is the first to know, without paying, and pays when pressed again', async () => {
    owed = () => json({ message: 'timeout' }, { status: 503 });
    backend.onFunction('create-netopia-payment-intent', (req) => (req.body as { shortfall_cup?: number }).shortfall_cup === 3000
      ? json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 })
      : json({ ok: false, error: 'recharge_shortfall', shortfall_cup: 3000, detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.' }, { status: 409 }));
    await open();
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Continuar al pago'));
    const notice = await waitFor(() => { const e = [...document.querySelectorAll('[role="alert"]')].find((n) => OWED.test(n.textContent ?? '')); expect(e).toBeTruthy(); return e!; });
    expect(notice.textContent).toMatch(/Te llegan 22,000 TriciCoin\..*Si estás de acuerdo, continúa con el pago\./);
    expect(screenText()).not.toContain('Actualiza la app');
    expect(payments()).toHaveLength(1);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall_cup: 3000 });
  });

  it('says nothing when nothing is owed', async () => {
    await open();
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).not.toHaveProperty('shortfall_cup');
  });

  it('is named in the history', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([{
      account_id: '22222222-2222-4222-8222-222222222222', account_type: 'customer_cash', transaction_id: '44444444-4444-4444-8444-444444444444',
      created_at: '2026-12-20T15:00:00Z', txn_type: 'refund', txn_status: 'posted', reference_category: null, kind: 'recharge_recovery',
      net_amount: -3000, leg_amounts: [-3000], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
    }]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Descuento por una recarga devuelta'));
  });
});
