// ============================================================
// Before paying in the rider app, the form says what comes out of the recharge to cover an earlier one that was
// returned after its balance was spent, and what arrives (TG-493). The server opens the payment only
// when those numbers, at the exchange rate of the payment, were on screen.
// ============================================================
import { act } from 'react';
import { Dimensions } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { exchangeRateService, setOnlineStatus } from '@tricigo/api';

const checkout = vi.hoisted(() => ({ present: vi.fn() }));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: checkout.present, prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const USER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = {
  id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 100, held_balance: 0,
  balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
};
const OWED = /De esta recarga se descuentan/;

let backend: FakeSupabase;
let owed: () => Response;
let rate: () => Response;
const payments = () => backend.calls('create-netopia-payment-intent');
const footer = () => document.querySelector('[data-testid="bottom-sheet-footer"]')!.textContent;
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

async function open() {
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
  await press(getButton('Recargar'));
}

beforeEach(async () => {
  setOnlineStatus(true);
  setSearchParams({});
  exchangeRateService.invalidateCache();
  owed = () => json(0);
  rate = () => json([{ usd_cup_rate: 500, is_current: true }]);
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT.id));
  backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => owed());
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ACCOUNT]));
  backend.onPath('/rest/v1/exchange_rates', async (req) => { const r = rate(); return r.ok ? restRowsResponse(req, await r.json()) : r; });
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
  await backend.signIn({ id: USER, phone: '+5350000001' });
  useAuthStore.getState().setUser({ id: USER, phone: '+5350000001', full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never);
});

describe('a recharge with an earlier one left to cover', { timeout: 30_000 }, () => {
  it('says what it covers and what arrives, and pays with that amount', async () => {
    owed = () => json(3000);
    await open();
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 3,000 TriciCoin: una recarga anterior se devolvió a la tarjeta cuando ya habías usado ese saldo.'));
    // 20 USD at 500.
    // Next to the button, which is in view wherever the form is.
    expect(document.querySelector('[data-testid="bottom-sheet-footer"]')!.textContent).toBe('Se descuentan 3,000 y te llegan 7,000 TriciCoin.Pagar con tarjeta');
    expect(screenText()).not.toMatch(/para la próxima|Si estás de acuerdo/);
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 20, shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 } });
  });

  it('says what stays for the next one when the recharge does not cover it all', async () => {
    owed = () => json(25000);
    await open();
    await waitFor(() => expect(screenText()).toContain('De esta recarga se descuentan 10,000 TriciCoin'));
    expect(screenText()).toContain('Se descuentan 10,000 y te llegan 0 TriciCoin.');
    expect(screenText()).toContain('Quedan 15,000 TriciCoin para la próxima.');
  });

  it('says it when the server is the first to know, without paying, and pays when pressed again', async () => {
    owed = () => json({ message: 'timeout' }, { status: 503 });
    answers(3000, 500);
    await open();
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(screenText()).toContain('Se descuentan 3,000 y te llegan 7,000 TriciCoin.'));
    expect(screenText()).toContain('Si estás de acuerdo, continúa con el pago.');
    expect(vi.mocked(Toast.show)).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'error' }));
    expect(payments()).toHaveLength(1);
    // useDebouncePress takes one press a second.
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 } });
  });

  it('asks again when the exchange rate changed since the sheet opened: more would come out than what it said', async () => {
    owed = () => json(25000);
    rate = () => json([{ usd_cup_rate: 490, is_current: true }]);
    answers(25000, 500);
    await open();
    await waitFor(() => expect(footer()).toBe('Se descuentan 9,800 y te llegan 0 TriciCoin.Pagar con tarjeta'));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(footer()).toBe('Se descuentan 10,000 y te llegan 0 TriciCoin.Pagar con tarjeta'));
    expect(screenText()).toContain('Si estás de acuerdo, continúa con el pago.');
    expect(payments().map((p) => p.body)).toMatchObject([{ shortfall: { covers_cup: 9800 } }]);
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 25000, covers_cup: 10000, arrives_cup: 0 } });
  });

  it('without an exchange rate it does not make up the discount, and the first press only asks for it', async () => {
    owed = () => json(25000);
    rate = () => json({ message: 'timeout' }, { status: 503 });
    answers(25000, 490);
    await open();
    await waitFor(() => expect(screenText()).toContain('Faltan 25,000 TriciCoin de una recarga anterior que se devolvió a la tarjeta cuando ya habías usado ese saldo. Antes de pagar te decimos cuánto se descuenta de esta.'));
    expect(screenText()).not.toMatch(/[Ss]e descuentan|te llegan|para la próxima/);
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(footer()).toBe('Se descuentan 9,800 y te llegan 0 TriciCoin.Pagar con tarjeta'));
    expect(screenText()).toContain('Quedan 15,200 TriciCoin para la próxima.');
    // The server did not open anything: it had not been told what the person would lose.
    expect(payments()).toHaveLength(1);
    expect(payments()[0]!.body).not.toHaveProperty('shortfall');
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 25000, covers_cup: 9800, arrives_cup: 0 } });
  });

  it('what the server refused with is newer than what was read when the sheet opened', async () => {
    let read!: (response: Response) => void;
    backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => new Promise<Response>((resolve) => { read = resolve; }));
    answers(3000, 500);
    await open();
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(screenText()).toContain('Se descuentan 3,000 y te llegan 7,000 TriciCoin.'));
    await act(async () => read(json(0)));
    await flush();
    expect(screenText()).toContain('Se descuentan 3,000 y te llegan 7,000 TriciCoin.');
    // useDebouncePress takes one press a second.
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 } });
  });

  it('says it again when another recharge covered it meanwhile and the dollar fell: less arrives than what it said', async () => {
    owed = () => json(500);
    answers(0, 470);
    await open();
    await waitFor(() => expect(footer()).toBe('Se descuentan 500 y te llegan 9,500 TriciCoin.Pagar con tarjeta'));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(footer()).toBe('Te llegan 9,400 TriciCoin.Pagar con tarjeta'));
    expect(screenText()).toContain('Ya no se descuenta nada de esta recarga, y el cambio del dólar es otro.');
    expect(screenText()).toContain('Si estás de acuerdo, continúa con el pago.');
    expect(screenText()).not.toMatch(OWED);
    expect(payments()).toHaveLength(1);
    await new Promise((done) => setTimeout(done, 1000));
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(2));
    expect(payments()[1]!.body).toMatchObject({ shortfall: { owed_cup: 0, covers_cup: 0, arrives_cup: 9400 } });
  });

  // The tab stays mounted when somebody else signs in on this phone.
  describe('another account signs in with the wallet open', () => {
    const OTHER = '99999999-9999-4999-8999-999999999999';
    // Their session too: the country of the card starts with the phone it confirmed (TG-491).
    const signIn = async (id: string) => {
      await backend.signIn({ id, phone: '+5350000002' });
      await act(async () => useAuthStore.getState().setUser({ id, phone: '+5350000002', full_name: 'Eva', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never));
    };
    const theirs = () => backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...ACCOUNT, user_id: OTHER, balance: 734 }]));
    const saidNothing = () => {
      expect(screenText()).toMatch(/734 TriciCoin/);
      expect(screenText()).not.toMatch(/3,000|[Ss]e descuentan|Faltan/);
    };
    const reopens = async () => {
      owed = () => json(0);
      await press(getButton('Recargar'));
      await waitFor(() => getButton('Pagar con tarjeta'));
      await flush();
      saidNothing();
      await press(getButton('Pagar con tarjeta'));
      await waitFor(() => expect(payments().length).toBeGreaterThan(0));
      expect(payments().at(-1)!.body).not.toHaveProperty('shortfall');
    };

    it('the form closes, and what the first one owed is neither shown nor sent', async () => {
      owed = () => json(3000);
      await open();
      await waitFor(() => expect(screenText()).toMatch(OWED));
      theirs();
      await signIn(OTHER);
      await waitFor(saidNothing);
      expect(queryAllButtons('Pagar con tarjeta')).toHaveLength(0);
      await reopens();
    });

    it('nor when it is answered after the change', async () => {
      let answer!: (response: Response) => void;
      backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => new Promise<Response>((resolve) => { answer = resolve; }));
      await open();
      await waitFor(() => expect(answer).toBeTypeOf('function'));
      theirs();
      await signIn(OTHER);
      await waitFor(saidNothing);
      await act(async () => answer(json(3000)));
      await flush();
      backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => owed());
      saidNothing();
      await reopens();
    });

    it('nor when the server refuses the payment of the first one after the change', async () => {
      let refuse!: (response: Response) => void;
      backend.onFunction('create-netopia-payment-intent', () => new Promise<Response>((resolve) => { refuse = resolve; }));
      await open();
      await press(getButton('Pagar con tarjeta'));
      await waitFor(() => expect(refuse).toBeTypeOf('function'));
      theirs();
      await signIn(OTHER);
      await waitFor(saidNothing);
      await act(async () => refuse(json({ ok: false, error: 'recharge_shortfall', shortfall: { owed_cup: 3000, covers_cup: 3000, arrives_cup: 7000 }, exchange_rate: 500, detail: 'x' }, { status: 409 })));
      await act(async () => { await new Promise((done) => setTimeout(done, 500)); });
      expect(queryAllButtons('Pagar con tarjeta')).toHaveLength(0);
      saidNothing();
    });
  });

  // The payment of the first one goes on in the server: only its screen is not theirs any more.
  describe('another account signs in while a payment is followed', () => {
    const OTHER = '99999999-9999-4999-8999-999999999999';
    const INTENT = '33333333-3333-4333-8333-333333333333';
    const paid = { id: INTENT, user_id: USER, status: 'completed', amount_cup: 10000, recovers_cup: 3000, error_message: null };
    const toasts = () => vi.mocked(Toast.show).mock.calls.map(([toast]) => `${toast.text1} ${toast.text2 ?? ''}`);
    const change = async () => {
      backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...ACCOUNT, user_id: OTHER, balance: 734 }]));
      owed = () => json(0);
      await act(async () => useAuthStore.getState().setUser({ id: OTHER, phone: '+5350000002', full_name: 'Eva', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never));
      await waitFor(() => expect(screenText()).toMatch(/734 TriciCoin/));
      vi.mocked(Toast.show).mockClear();
    };
    const pays = async () => {
      owed = () => json(3000);
      backend.onFunction('create-netopia-payment-intent', () => json({ ok: true, intentId: INTENT, redirectUrl: 'https://checkout.example/pay', amountCupCredited: 10000 }));
      await open();
      await waitFor(() => expect(footer()).toContain('te llegan 7,000 TriciCoin.'));
      await press(getButton('Pagar con tarjeta'));
    };

    it('they do not see that it arrived, when it was being asked', async () => {
      let answer!: () => void;
      backend.onPath('/rest/v1/payment_intents', (req) => new Promise<Response>((resolve) => { answer = () => resolve(restRowsResponse(req, [paid])); }));
      await pays();
      await waitFor(() => expect(answer).toBeTypeOf('function'));
      await change();
      await act(async () => answer());
      await flush();
      expect(toasts()).toEqual([]);
      expect(screenText()).toMatch(/734 TriciCoin/);
    });

    it('nor the payment that was still open', async () => {
      let close!: () => void;
      checkout.present.mockImplementationOnce(() => new Promise<void>((resolve) => { close = resolve; }));
      backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [paid]));
      await pays();
      await waitFor(() => expect(close).toBeTypeOf('function'));
      await change();
      await act(async () => close());
      await flush();
      expect(toasts()).toEqual([]);
      expect(backend.requests.filter((r) => r.path.includes('/payment_intents'))).toEqual([]);
    });

    it('nor its receipt', async () => {
      let answer: ((response: Response) => void) | undefined;
      backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [paid]));
      await pays();
      await waitFor(() => expect(toasts().join()).toMatch(/\+7.?000 TriciCoin/));
      backend.onPath('/rest/v1/wallet_receipts', () => (answer ? json([]) : new Promise<Response>((resolve) => { answer = resolve; })));
      await waitFor(() => expect(answer).toBeTypeOf('function'), 6000);
      await change();
      await act(async () => answer!(json([{ payment_intent_id: INTENT, receipt_no: 'R-1', pdf_storage_path: 'receipts/of-the-first.pdf' }])));
      await flush();
      expect(toasts()).toEqual([]);
    });
  });

  // An iPhone in Spanish writes the decimals with a comma: it paid 20 and said the numbers of 20.
  it.each(['20,50', '20.50'])('%s is 20.50 in the summary, in the fee and in the payment', async (typed) => {
    owed = () => json(10100);
    await open();
    await typeInto(getField('Otro monto'), typed);
    await waitFor(() => expect(footer()).toContain('Se descuentan 10,100 y te llegan 150 TriciCoin.'));
    expect(screenText()).toContain('Pagas $21.11 USD (incluye $0.61 de comisión)');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 20.5, shortfall: { owed_cup: 10100, covers_cup: 10100, arrives_cup: 150 } });
  });

  it.each([['20.5.5', 'Monto inválido'], ['1,000', 'Monto inválido'], ['50abc', 'Monto inválido'], ['19', 'Mínimo $20 USD'], ['501', 'Máximo $500 USD']])(
    '%s is not turned into another amount: it says «%s» and there is no payment', async (typed, why) => {
      owed = () => json(3000);
      await open();
      await typeInto(getField('Otro monto'), typed);
      await waitFor(() => expect(screenText()).toContain(why));
      expect(screenText()).not.toMatch(/Pagas \$|te llegan/);
      expect(isDisabled(getButton('Pagar con tarjeta'))).toBe(true);
    });

  // At 200 % "$100" and "$200" broke between their digits with four in a row.
  it.each([[1, '20%'], [1.3, '20%'], [2, '45%']])('with the text at %f the amounts take %s of the row each, and none breaks', async (fontScale, minWidth) => {
    const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale });
    try {
      await open();
      for (const amount of ['$20', '$50', '$100', '$200']) {
        const text = getByText(amount);
        expect(getComputedStyle(text.parentElement!).minWidth, amount).toBe(minWidth);
        expect(getComputedStyle(text).whiteSpace, amount).toBe('nowrap');
      }
    } finally { dimensions.mockRestore(); }
  });

  it('says nothing when nothing is owed', async () => {
    await open();
    await waitFor(() => expect(backend.requests.some((r) => r.path.endsWith('/get_my_recharge_shortfall'))).toBe(true));
    expect(screenText()).not.toMatch(OWED);
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).not.toHaveProperty('shortfall');
  });

  it('is named in the history', async () => {
    backend.onPath('/rest/v1/rpc/get_my_wallet_movements', () => json([{
      account_id: '22222222-2222-4222-8222-222222222222', account_type: 'customer_cash', transaction_id: '44444444-4444-4444-8444-444444444444',
      created_at: '2026-12-20T15:00:00Z', txn_type: 'refund', txn_status: 'posted', reference_category: null, kind: 'recharge_recovery',
      net_amount: -3000, leg_amounts: [-3000], ride_id: null, payment_intent_id: null, gift_note: null, gift_reversed: null,
    }]));
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toContain('Descuento por una recarga devuelta'));
    expect(screenText()).toMatch(/[-−]\s?3,000/);
  });
});
