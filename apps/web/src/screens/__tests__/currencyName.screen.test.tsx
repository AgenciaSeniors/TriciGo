// ============================================================
// TG-81: the currency is "TriciCoin" on every web page that names it
// (Eduardo, 2026-12-08), not "créditos de viaje", "TC" or "TRC".
//
// The pages the branch changed, drawn for real against a fake backend. The
// legal texts (terms, privacy) keep "créditos" on purpose and are not here.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { exchangeRateService } from '@tricigo/api';
import { getButton, getField, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

vi.mock('next/dynamic', () => ({ default: () => () => null }));

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };

vi.mock('@/app/providers', () => ({
  useAuth: () => ({ user: RIDER, isAuthenticated: true, isLoading: false, signOut: async () => undefined }),
}));

import WalletPage from '@/app/wallet/page';
import HelpPage from '@/app/profile/help/page';
import CorporatePage from '@/app/profile/corporate/page';
import ReferralPage from '@/app/profile/referral/page';
import ConductoresPage from '@/app/conductores/page';
import { TipFlow } from '@/components/TipFlow';

/** Any other name for the currency. */
const OLD_NAMES = /cr[eé]ditos? de viaje|\bTRC\b|\bTC\b/i;

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn(RIDER);
});

describe('TG-81: the web says TriciCoin', () => {
  it('the wallet page: title and the card purchase', async () => {
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Comprar TriciCoin'), 15000);
    expect(screenText()).toMatch(/TriciCoin/);
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  // Cross-review R1-01: the Wallet v2 notice said "1 TriciCoin ≡ 1 USD", over a card that shows the balance
  // in TriciCoin at 1 CUP each. Eduardo (2026-12-09): keep the notice, say what is true.
  const TRICICOIN_IS_USD = /TriciCoin\s*[≡=]\s*1?\s*(?:USD|US\$|\$)|1\s*(?:USD|US\$|\$)\s*[≡=]\s*1?\s*TriciCoin/i;
  const MIGRATED_WALLET = {
    balance: 41500, held_balance: 0, balance_usd_cents: 8300, held_balance_usd_cents: 0,
    migration_rate: 500, migration_bonus_pct: 5, anchor_usd_cents: 8300,
  };

  it('the wallet migration notice with a bonus: TriciCoin is one CUP, never one dollar', async () => {
    localStorage.removeItem('tricigo_wallet_migration_ack');
    exchangeRateService.invalidateCache();
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ usd_cup_rate: 970, is_current: true }]));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [MIGRATED_WALLET]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('¡Nuevo TriciCoin con bono!'), 15000);
    expect(screenText()).toContain(
      'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP) y, debajo, cuánto vale en USD. Te regalamos ~$3.95 (5%) como bienvenida al nuevo modelo.',
    );
    expect(screenText()).toMatch(/41[.,]?500 TriciCoin/);
    // TG-111: the whole balance at today's rate, then the protected anchor separately.
    // The historical migration rate still determines the notice's welcome bonus.
    expect(screenText()).toContain('≈ $42.78 USD · $83.00 con valor protegido');
    expect(screenText()).not.toMatch(TRICICOIN_IS_USD);
  }, 30000);

  it('the wallet migration notice without a bonus: TriciCoin is one CUP, never one dollar', async () => {
    localStorage.removeItem('tricigo_wallet_migration_ack');
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ ...MIGRATED_WALLET, migration_bonus_pct: 0 }]));
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('TriciCoin actualizado'), 15000);
    expect(screenText()).toContain(
      'Tu saldo ahora guarda su valor en dólares: lo ves en TriciCoin (1 TriciCoin = 1 CUP) y, debajo, cuánto vale en USD.',
    );
    expect(screenText()).not.toMatch(TRICICOIN_IS_USD);
  }, 30000);

  it('the help page: how to pay', async () => {
    await renderScreen(HelpPage);
    const question = await waitFor(() => getButton(/métodos de pago/), 15000);
    await press(question);
    // This answer only: "¿Qué son los TriciCoins?" defines them as trip credit on purpose.
    const answer = document.getElementById(question.getAttribute('aria-controls')!)!;
    expect(answer.hidden).toBe(false);
    expect(answer.textContent).toContain('Aceptamos efectivo y TriciCoin.');
    expect(answer.textContent).toContain('TriciCoin se recarga con tarjeta');
    expect(answer.textContent).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the company page: budget, per-ride cap and the policy editor', async () => {
    const account = {
      id: '44444444-4444-4444-8444-444444444444', name: 'Empresa Prueba', contact_phone: '+5350000002',
      contact_email: null, tax_id: null, status: 'approved', created_by: RIDER.id, monthly_budget_trc: 50000,
      per_ride_cap_trc: 5000, allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
      current_month_spent: 0, approved_at: '2026-12-01T00:00:00Z', suspended_at: null, suspended_reason: null,
      commission_percent: null, is_fleet_owner: false, created_at: '2026-12-01T00:00:00Z',
    };
    // getMyAccounts and getEmployeeRole both read corporate_employees.
    backend.onPath('/rest/v1/corporate_employees', (req) =>
      restRowsResponse(req, [{ corporate_account_id: account.id, role: 'admin', corporate_accounts: account }]),
    );
    // Cross-review R1-03: the company's balance, which the page printed as "TRC".
    backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json({ available: 12345, held: 0 }));
    await renderScreen(CorporatePage);
    await waitFor(() => expect(screenText()).toMatch(/5[.,]?000 TriciCoin/), 15000);
    expect(screenText()).toContain('TriciCoin restante');
    await waitFor(() => expect(screenText()).toMatch(/Saldo corporativo12[.,]?345 TriciCoin/));

    await press(getButton('Editar políticas'));
    await waitFor(() => expect(screenText()).toContain('Presupuesto mensual (TriciCoin)'));
    expect(screenText()).toContain('Tope por viaje (TriciCoin)');
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the referral page: the bonus goes to the balance', async () => {
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toMatch(/en TriciCoin, acreditados directamente a tu saldo/), 15000);
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the drivers landing: rides in cash or TriciCoin', async () => {
    await renderScreen(ConductoresPage);
    await waitFor(() => expect(screenText()).toContain('Acepta viajes en efectivo o con TriciCoin'), 15000);
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);

  it('the tip after a ride: chips and the free amount in TriciCoin', async () => {
    await renderScreen(() => <TipFlow rideId="r1" userId={RIDER.id} fareCup={2000} onTipSubmitted={() => {}} />);
    await waitFor(() => expect(screenText()).toMatch(/TriciCoin/), 15000);
    await press(getButton(/Otro monto/));
    expect(getField('Escribe un monto en TriciCoin')).toBeTruthy();
    expect(screenText()).not.toMatch(OLD_NAMES);
  }, 30000);
});
