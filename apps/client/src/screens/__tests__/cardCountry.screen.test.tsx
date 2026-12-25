// ============================================================
// "País de la tarjeta" before paying in the rider app (TG-491): NETOPIA was told "București, Romania"
// for everybody. It starts with the country of the account's phone, the person can change it, and
// without one the payment does not start.
// ============================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { setOnlineStatus } from '@tricigo/api';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import CorporateScreen from '../../../app/profile/corporate';
import WalletScreen from '../../../app/(tabs)/wallet';

const USER = '11111111-1111-4111-8111-111111111111';
const ACCOUNT = {
  id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 100, held_balance: 0,
  balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null, migration_bonus_pct: null, anchor_usd_cents: null,
};
const COMPANY = {
  id: '33333333-3333-4333-8333-333333333333', name: 'Hostal Sol', status: 'approved', created_by: USER,
  monthly_budget_trc: 0, per_ride_cap_trc: 0, current_month_spent: 0,
  allowed_service_types: [], allowed_hours_start: null, allowed_hours_end: null,
};
const MISSING = 'Elige el país de la tarjeta.';

let backend: FakeSupabase;
const payments = () => backend.calls('create-netopia-payment-intent');
const field = (name: string) => getButton(`País de la tarjeta: ${name}`);

async function signIn(phone: string | null) {
  await backend.signIn({ id: USER, phone });
  useAuthStore.getState().setUser({ id: USER, phone, full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never);
}

beforeEach(() => {
  setOnlineStatus(true);
  setSearchParams({});
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(ACCOUNT.id));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [ACCOUNT]));
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
});

describe('the recharge of the rider', { timeout: 30_000 }, () => {
  async function open(phone: string | null) {
    await signIn(phone);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
    await press(getButton('Recargar'));
  }

  it('starts with the country of the phone and pays with it', async () => {
    await open('+5350000001');
    field('Cuba');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'CU', amount_usd: 20 });
  });

  it('is changed inside the same sheet: the common countries, and any other by its name', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    // The list takes the place of the form, which would be under the keyboard.
    expect(queryAllButtons('Pagar con tarjeta')).toHaveLength(0);
    for (const name of ['Cuba', 'Estados Unidos', 'España', 'México', 'Brasil', 'Italia', 'Canadá', 'Uruguay']) getButton(name);

    const search = getField('Escribe el nombre del país');
    await typeInto(search, 'zzz');
    expect(screenText()).toContain('No encontramos ese país.');
    await typeInto(search, 'a');
    expect(screenText()).toContain('Hay más países. Escribe otra letra.');
    await typeInto(search, 'panama');
    expect(queryAllButtons('Cuba')).toHaveLength(0);
    await press(getButton('Panamá'));

    field('Panamá');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'PA' });
  });

  it('stays as it was when the list is left', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('Cancelar'));
    field('Cuba');
    expect(payments()).toHaveLength(0);
  });

  it('is asked for with no phone: says so at the field and sends nothing', async () => {
    await open(null);
    field('Elige el país');
    expect(screenText()).not.toContain(MISSING);
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain(MISSING);
    expect(payments()).toHaveLength(0);
    await press(field('Elige el país'));
    await press(getButton('España'));
    expect(screenText()).not.toContain(MISSING);
  });
});

describe('the recharge of a company', { timeout: 30_000 }, () => {
  async function open(phone: string | null) {
    await signIn(phone);
    await renderScreen(CorporateScreen);
    await press(await waitFor(() => getButton(tr('corporate.billing_section', { ns: 'rider' }))));
    await typeInto(await waitFor(() => getField(tr('corporate.recharge_amount_usd', { ns: 'rider' }))), '100');
  }
  const pay = () => press(getButton(tr('corporate.recharge_btn', { ns: 'rider' })));

  it('pays with the country the administrator chooses', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('México'));
    await pay();
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX', corporate_account_id: COMPANY.id });
  });

  it('is asked for with no phone', async () => {
    await open(null);
    await pay();
    expect(screenText()).toContain(MISSING);
    expect(payments()).toHaveLength(0);
  });
});
