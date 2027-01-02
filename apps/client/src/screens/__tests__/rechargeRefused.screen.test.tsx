// ============================================================
// A card payment that does not go through says why in the language of the app, and nothing that may not be so:
// NETOPIA can confirm it after a refusal. What is kept of some of them is a page of HTML, and it was shown.
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Toast from 'react-native-toast-message';
import { i18n } from '@tricigo/i18n';
import { press, renderScreen, screenText, waitFor, getButton } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(async () => 'returned'), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { exchangeRateService, setOnlineStatus } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import WalletScreen from '../../../app/(tabs)/wallet';

const USER = '11111111-1111-4111-8111-111111111111';
const INTENT = '33333333-3333-4333-8333-333333333333';
const ACCOUNT = {
  id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 100, held_balance: 0,
  balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
};
let backend: FakeSupabase;

beforeEach(async () => {
  vi.mocked(Toast.show).mockClear();
  setOnlineStatus(true);
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT.id));
  backend.onPath('/rest/v1/rpc/get_my_recharge_shortfall', () => json(0));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ACCOUNT]));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 500, is_current: true }]));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: true, intentId: INTENT, redirectUrl: 'https://checkout.example/pay', amountCupCredited: 10000 }));
  await backend.signIn({ id: USER, phone: '+5350000001' });
  useAuthStore.getState().setUser({ id: USER, phone: '+5350000001', full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never);
});

const pays = async () => {
  await renderScreen(WalletScreen);
  await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
  await press(getButton(i18n.t('common:wallet.recharge')));
  await press(getButton(i18n.t('common:wallet.pay_with_card')));
};

const SAYS = {
  es: { title: 'El pago no se completó', cvv: 'El código de seguridad (CVV) no es correcto.', other: 'El pago no fue aprobado.', check: 'Antes de pagar otra vez, mira si el saldo ya llegó.', notOpened: 'No pudimos abrir el pago. Inténtalo de nuevo en unos minutos.' },
  en: { title: 'The payment didn\'t go through', cvv: 'The security code (CVV) is not correct.', other: 'The payment was not approved.', check: 'Before you pay again, check whether the balance has arrived.', notOpened: "We couldn't open the payment. Try again in a few minutes." },
  pt: { title: 'O pagamento não foi concluído', cvv: 'O código de segurança (CVV) não está correto.', other: 'O pagamento não foi aprovado.', check: 'Antes de pagar de novo, veja se o saldo já chegou.', notOpened: 'Não conseguimos abrir o pagamento. Tente de novo em alguns minutos.' },
} as const;
const errors = () => vi.mocked(Toast.show).mock.calls.map(([toast]) => toast).filter((toast) => toast.type === 'error');

describe.each(['es', 'en', 'pt'] as const)('a payment that was refused, in %s', { timeout: 30_000 }, (lng) => {
  beforeEach(async () => { await i18n.changeLanguage(lng); });
  afterEach(async () => { await i18n.changeLanguage('es'); });

  it.each([
    ['Invalid CVV', 'cvv'],
    ['Error: netopia returned non-JSON response (HTTP 403): <!doctype html><meta charset="utf-8">', 'other'],
  ] as const)('%s', async (kept, why) => {
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: USER, status: 'failed', error_message: kept }]));
    await pays();
    await waitFor(() => expect(errors()).toHaveLength(1));
    expect(errors()[0]).toMatchObject({ text1: SAYS[lng].title, text2: `${SAYS[lng][why]} ${SAYS[lng].check}` });
  });

  it('one that never opened', async () => {
    backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_disabled', detail: 'NETOPIA payments are currently disabled' }, { status: 503 }));
    await pays();
    await waitFor(() => expect(errors()).toHaveLength(1));
    expect(errors()[0]!.text1).toBe(SAYS[lng].notOpened);
  });
});
