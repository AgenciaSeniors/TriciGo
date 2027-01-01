// ============================================================
// Before paying on tricigo.com/wallet, the form says what comes out of the recharge to cover an earlier one that was
// returned after its balance was spent, and what arrives (TG-493). The server opens the payment only
// when those numbers, at the exchange rate of the payment, were on screen.
// ============================================================
import { act, type AnchorHTMLAttributes } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/wallet',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: null, isAuthenticated: false, isLoading: false }) }));

import { exchangeRateService } from '@tricigo/api';
import WalletPage from '@/app/wallet/page';

const USER = '11111111-1111-4111-8111-111111111111';
const OWED = /De esta recarga se descuentan/;

let backend: FakeSupabase;
let owed: () => Response;
let rate: () => Response;
const payments = () => backend.calls('create-netopia-payment-intent');
// The server: it opens the payment only when the app said the numbers of this rate.
const answers = (owedCup: number, rate: number) => backend.onFunction('create-netopia-payment-intent', (req) => {
  const body = req.body as { amount_usd: number; shortfall?: unknown };
  const credited = Math.round(body.amount_usd * rate);
  const covers = Math.min(owedCup, credited);
  const shortfall = { owed_cup: owedCup, covers_cup: covers, arrives_cup: credited - covers };
  const said = body.shortfall as typeof shortfall | undefined;
  return (owedCup === 0 ? !said || said.arrives_cup <= credited : JSON.stringify(said) === JSON.stringify(shortfall))
    ? json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 })
    : json({ ok: false, error: 'recharge_shortfall', shortfall, exchange_rate: rate, detail: 'Falta cubrir una recarga devuelta. Actualiza la app o recarga en tricigo.com.' }, { status: 409 });
});

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.history.replaceState({}, '', '/wallet');
  exchangeRateService.invalidateCache();
  owed = () => json(0);
  rate = () => json([{ usd_cup_rate: 500, is_current: true }]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  const account = { id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 0, held_balance: 0 };
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(account.id));
  backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => owed());
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
  backend.onPath('/rest/v1/exchange_rates', async (req) => { const r = rate(); return r.ok ? restRowsResponse(req, await r.json()) : r; });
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
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 50, shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 22000 } });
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
    answers(3000, 500);
    await open();
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Continuar al pago'));
    const notice = await waitFor(() => { const e = [...document.querySelectorAll('[role="alert"]')].find((n) => OWED.test(n.textContent ?? '')); expect(e).toBeTruthy(); return e!; });
    expect(notice.textContent).toMatch(/Te llegan 22,000 TriciCoin\..*Si estás de acuerdo, continúa con el pago\./);
    expect(screenText()).not.toContain('Actualiza la app');
    expect(payments()).toHaveLength(1);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 22000 } });
  });

  it('what the server refused with is newer than what was read when the form opened', async () => {
    let read!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => new Promise<Response>((resolve) => { read = resolve; }));
    answers(3000, 500);
    await open();
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(screenText()).toContain('Te llegan 22,000 TriciCoin.'));
    await act(async () => read(json(0)));
    await flush();
    expect(screenText()).toContain('Te llegan 22,000 TriciCoin.');
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 22000 } });
  });

  it('asks again when the exchange rate changed since the page read it: more would come out than what it said', async () => {
    owed = () => json(30000);
    rate = () => json([{ usd_cup_rate: 490, is_current: true }]);
    answers(30000, 500);
    await open();
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 24,500 TriciCoin'));
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 25,000 TriciCoin'));
    expect(screenText()).toContain('Si estás de acuerdo, continúa con el pago.');
    expect(payments().map((p) => p.body)).toMatchObject([{ shortfall: { covers_cup: 24500 } }]);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 30000, covers_cup: 25000, arrives_cup: 0 } });
  });

  it('without an exchange rate it does not make up the discount, and the first press only asks for it', async () => {
    owed = () => json(30000);
    rate = () => json({ message: 'timeout' }, { status: 503 });
    answers(30000, 490);
    await open();
    await waitFor(() => expect(screenText()).toContain('Faltan 30,000 TriciCoin de una recarga anterior que se devolvió a la tarjeta cuando ya habías usado ese saldo. Antes de pagar te decimos cuánto se descuenta de esta.'));
    expect(screenText()).not.toMatch(/[Ss]e descuentan|Te llegan|para la próxima/);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 24,500 TriciCoin'));
    expect(screenText()).toContain('Te llegan 0 TriciCoin.');
    expect(screenText()).toContain('Quedan 5,500 TriciCoin para la próxima.');
    // The server did not open anything: it had not been told what the person would lose.
    expect(payments()).toHaveLength(1);
    expect(payments()[0]!.body).not.toHaveProperty('shortfall');
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 30000, covers_cup: 24500, arrives_cup: 0 } });
  });

  it('says it again when another recharge covered it meanwhile and the dollar fell: less arrives than what it said', async () => {
    owed = () => json(3000);
    answers(0, 430);
    await open();
    await waitFor(() => expect(screenText()).toContain('Te llegan 22,000 TriciCoin.'));
    await press(getButton('Continuar al pago'));
    const notice = await waitFor(() => { const e = [...document.querySelectorAll('[role="alert"]')].find((n) => /Te llegan 21,500 TriciCoin/.test(n.textContent ?? '')); expect(e).toBeTruthy(); return e!; });
    expect(notice.textContent).toBe('Ya no se descuenta nada de esta recarga, y el cambio del dólar es otro. Te llegan 21,500 TriciCoin. Si estás de acuerdo, continúa con el pago.');
    expect(screenText()).not.toMatch(OWED);
    expect(payments()).toHaveLength(1);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 0, covers_cup: 0, arrives_cup: 21500 } });
  });

  // Somebody signs in on this browser while the server answers the payment of the person before.
  describe('another account signs in while the payment opens', () => {
    const OTHER = '99999999-9999-4999-8999-999999999999';
    it.each([
      ['it opened', { ok: true, intentId: '33333333-3333-4333-8333-333333333333', redirectUrl: `${window.location.origin}/wallet#checkout-of-the-first` }, 200],
      ['it was refused', { ok: false, error: 'recharge_shortfall', shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 22000 }, exchange_rate: 500, detail: 'x' }, 409],
    ])('they are not taken to it, nor told of it: %s', async (_name, answer, status) => {
      let respond!: (response: Response) => void;
      backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => { respond = resolve; }));
      owed = () => json(3000);
      await open();
      await waitFor(() => expect(screenText()).toContain('Te llegan 22,000 TriciCoin.'));
      await press(getButton('Continuar al pago'));
      await waitFor(() => expect(respond).toBeTypeOf('function'));
      owed = () => json(0);
      await act(async () => { await backend.signIn({ id: OTHER, phone: '+5350000002' }); });
      await waitFor(() => expect(getField('Monto de recarga en USD').getAttribute('value')).toBe(''));
      await act(async () => respond(json(answer, { status })));
      await flush();
      expect(window.location.hash).toBe('');
      expect(screenText()).not.toMatch(/3,000|22,000|[Ss]e descuentan|Redirigiendo/);
    });
  });

  it('the amount and what it covers stay as they were sent while the payment opens', async () => {
    owed = () => json(30000);
    let answer!: (response: Response) => void;
    backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await open();
    await waitFor(() => expect(screenText()).toContain('Te llegan 0 TriciCoin.'));
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(isDisabled(getField('Monto de recarga en USD'))).toBe(true);
    for (const quick of ['$20', '$100']) {
      expect(isDisabled(getButton(quick))).toBe(true);
      await act(async () => getButton(quick).click());
    }
    expect(screenText()).toContain('De esta recarga se descuentan 25,000 TriciCoin');
    expect(screenText()).toContain('Te llegan 0 TriciCoin.');
    await act(async () => answer(json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 })));
    await waitFor(() => expect(isDisabled(getField('Monto de recarga en USD'))).toBe(false));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 50, shortfall: { covers_cup: 25000, arrives_cup: 0 } });
  });

  it('says nothing when nothing is owed', async () => {
    await open();
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).not.toHaveProperty('shortfall');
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
