// ============================================================
// "País de la tarjeta" before paying in the rider app (TG-491): NETOPIA was told "București, Romania"
// for everybody. It starts with the country of the account's phone, the person can change it, and
// without one the payment does not start.
//
// Seen on an Android phone: "Pagar con tarjeta" opened under the edge of the sheet, and the countries
// opened scrolled as far as the form was, with large text above their own title. jsdom has no layout:
// what is asked here is that the button is out of what scrolls and that each list is its own.
// ============================================================
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert, type ScrollViewProps } from 'react-native';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { setOnlineStatus } from '@tricigo/api';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

// react-native-web does not take contentOffset, where a list starts: it is read here.
const lists = vi.hoisted(() => new Map<string, ScrollViewProps>());
vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const ScrollView = (props: ScrollViewProps) => {
    if (props.testID) lists.set(props.testID, props);
    return createElement(actual.ScrollView, props);
  };
  return { ...actual, ScrollView, default: { ...actual, ScrollView } };
});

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

/**
 * What the server does with the country (payerCountry): the one chosen by hand goes; the one the screen
 * started with goes only if it is the one of the phone confirmed now, `confirmedNow`. Unset, it is.
 */
let confirmedNow: string | null | undefined;
const answerPayment = (req: { body: unknown }) => {
  const { billing_country: byHand, billing_country_shown: shown } = req.body as Record<string, string | undefined>;
  return byHand || confirmedNow === undefined || (shown && shown === confirmedNow)
    ? json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 })
    : json({ ok: false, error: 'billing_country_required', detail: 'x', country: confirmedNow }, { status: 422 });
};
const CHANGED = 'Revisa el país de tu tarjeta y vuelve a pagar.';

let backend: FakeSupabase;
const payments = () => backend.calls('create-netopia-payment-intent');
const field = (name: string) => getButton(`País de la tarjeta: ${name}`);
/** The list of the sheet that `node` scrolls in, or null when it stays in place. */
const listOf = (node: HTMLElement) => node.closest<HTMLElement>('[data-testid="recharge-form"], [data-testid="recharge-countries"]');

/** `profile` is users.phone, which its owner writes and proves nothing (00599); `phone` is the one of the session. */
async function signIn(phone: string | null, { confirmed = true, profile = phone }: { confirmed?: boolean; profile?: string | null } = {}) {
  await backend.signIn({ id: USER, phone, phoneConfirmed: confirmed });
  useAuthStore.getState().setUser({ id: USER, phone: profile, full_name: 'Ana', role: 'customer', level: 'bronce', is_active: true, email: null, avatar_url: null } as never);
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
  confirmedNow = undefined;
  backend.onFunction('create-netopia-payment-intent', answerPayment);
});

const UNPROVED = [
  ['a phone only in the profile', null, { profile: '+12025550140' }],
  ['a phone of the session that nobody confirmed', '+12025550140', { confirmed: false }],
] as const;

/**
 * With the screen open, the account changes its phone. `told`: the session of this device knows, and the
 * screen shows it. `not told`: it was in another place, or with verifyPhoneLink, and only the server knows.
 */
const PHONE_CHANGES = [
  ['no phone', null, true, null], ['a phone nobody confirmed', '+34600000001', false, null], ['another confirmed phone', '+34600000001', true, 'ES'],
] as const;
/** Changes the session, before or after anybody listens. */
async function changeSession(phone: string | null, phoneConfirmed: boolean) {
  await act(async () => {
    await backend.signIn({ id: USER, phone, phoneConfirmed });
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
afterEach(() => { vi.restoreAllMocks(); });

describe('the recharge of the rider', { timeout: 30_000 }, () => {
  async function open(phone: string | null, how?: Parameters<typeof signIn>[1]) {
    await signIn(phone, how);
    await renderScreen(WalletScreen);
    await waitFor(() => expect(screenText()).toMatch(/100 TriciCoin/));
    await press(getButton('Recargar'));
  }

  it('starts with the country of the phone and pays with it', async () => {
    await open('+5350000001');
    field('Cuba');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU', amount_usd: 20 });
  });

  it.each(UNPROVED)('asks for it with %s, and sends nothing until it is chosen', async (_label, phone, how) => {
    await open(phone, how);
    field('Elige el país');
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain(MISSING);
    expect(payments()).toHaveLength(0);
    await press(field('Elige el país'));
    await press(getButton('España'));
    // The button takes a second tap within a second for a double tap.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1_000)); });
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'ES' });
  });

  it('starts with the confirmed phone, not with another one of the profile', async () => {
    await open('+5350000001', { profile: '+12025550140' });
    field('Cuba');
  });

  it.each(PHONE_CHANGES)('told of %s (%s, confirmed %s): it shows and pays with %s', async (_label, phone, confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    await changeSession(phone, confirmed);
    confirmedNow = code;
    await waitFor(() => field(code ? 'España' : 'Elige el país'));
    await press(getButton('Pagar con tarjeta'));
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(1));
      expect(payments()[0]!.body).toMatchObject({ billing_country_shown: code });
      expect(payments()[0]!.body).not.toHaveProperty('billing_country');
    } else {
      await waitFor(() => expect(screenText()).toContain(MISSING));
      expect(payments()).toHaveLength(0);
    }
  });

  it.each(PHONE_CHANGES)('not told of %s (%s, confirmed %s): the server refuses the old one and it shows %s', async (_label, _phone, _confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    confirmedNow = code;
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(screenText()).toContain(code ? CHANGED : MISSING));
    expect(payments()).toHaveLength(1);
    await waitFor(() => field(code ? 'España' : 'Elige el país'));
    // The button takes a second tap within a second for a double tap.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1_000)); });
    await press(getButton('Pagar con tarjeta'));
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(2));
      expect(payments()[1]!.body).toMatchObject({ billing_country_shown: 'ES' });
    } else expect(payments()).toHaveLength(1);
  });

  it('keeps the country chosen by hand when the session changes', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('México'));
    await changeSession('+34600000001', true);
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX' });
  });

  it('is changed inside the same sheet: the common countries, and any other by its name', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    // The list takes the place of the form, which would be under the keyboard.
    expect(queryAllButtons('Pagar con tarjeta')).toHaveLength(0);
    for (const name of ['Cuba', 'Estados Unidos', 'España', 'México', 'Brasil', 'Italia', 'Canadá', 'Uruguay']) getButton(name);

    const search = getField('Escribe el país');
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

  it('keeps "Pagar con tarjeta" in view: under the form, not at its end', async () => {
    await open('+5350000001');
    const pay = getButton('Pagar con tarjeta');
    expect(listOf(pay)).toBeNull();
    expect(pay.closest('[data-testid="bottom-sheet-footer"]')).not.toBeNull();
    for (const inForm of [field('Cuba'), getByText(/El pago con tarjeta solo funciona desde fuera de Cuba/)]) {
      expect(listOf(inForm)?.dataset.testid).toBe('recharge-form');
    }
  });

  it('opens the countries at their start, and the form where it was left', async () => {
    await open('+5350000001');
    const scrolledTo = (y: number) => act(async () => lists.get('recharge-form')!.onScroll!({ nativeEvent: { contentOffset: { x: 0, y } } } as never));
    await scrolledTo(300);
    const form = listOf(field('Cuba'))!;
    form.scrollTop = 300;
    await press(field('Cuba'));

    const countries = listOf(getField('Escribe el país'))!;
    expect(countries.dataset.testid).toBe('recharge-countries');
    expect(countries).not.toBe(form);
    expect(countries.scrollTop).toBe(0);
    expect(countries.contains(getByText('País de la tarjeta'))).toBe(true);

    await press(getButton('España'));
    expect(lists.get('recharge-form')!.contentOffset).toEqual({ x: 0, y: 300 });

    // Another recharge starts at the top.
    await press(getButton(tr('close')));
    await press(getButton('Recargar'));
    expect(lists.get('recharge-form')!.contentOffset).toEqual({ x: 0, y: 0 });
  });

  it('says what to type in a text that wraps, and not inside the field, where large text is cut', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    expect(getField('Escribe el país').getAttribute('placeholder')).toBeNull();
    getByText('Escribe el país');
  });

  it('stays as it was when the list is left', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('Cancelar'));
    field('Cuba');
    expect(payments()).toHaveLength(0);
  });

  it('is asked for with no phone: says so at the field, goes to it and sends nothing', async () => {
    await open(null);
    field('Elige el país');
    expect(screenText()).not.toContain(MISSING);
    // The button is always in view, and the field can be above or below what the form shows.
    // jsdom has no layout: the field starts 420 points down the form.
    Object.defineProperty(document.querySelector('[data-testid="recharge-country"]'), 'offsetTop', { value: 420 });
    const scrollTo = vi.spyOn(listOf(field('Elige el país')) as HTMLElement, 'scrollTo').mockImplementation(() => {});
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain(MISSING);
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 408, animated: true }));
    expect(payments()).toHaveLength(0);
    await press(field('Elige el país'));
    await press(getButton('España'));
    field('España');
    expect(screenText()).not.toContain(MISSING);
  });
});

describe('the recharge of a company', { timeout: 30_000 }, () => {
  async function open(phone: string | null, how?: Parameters<typeof signIn>[1]) {
    await signIn(phone, how);
    await renderScreen(CorporateScreen);
    await press(await waitFor(() => getButton(tr('corporate.billing_section', { ns: 'rider' }))));
    await typeInto(await waitFor(() => getField(tr('corporate.recharge_amount_usd', { ns: 'rider' }))), '100');
  }
  const pay = () => press(getButton(tr('corporate.recharge_btn', { ns: 'rider' })));

  it.each(PHONE_CHANGES)('told of %s (%s, confirmed %s): it shows and pays with %s', async (_label, phone, confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    await changeSession(phone, confirmed);
    confirmedNow = code;
    await waitFor(() => field(code ? 'España' : 'Elige el país'));
    await pay();
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(1));
      expect(payments()[0]!.body).toMatchObject({ billing_country_shown: code });
      expect(payments()[0]!.body).not.toHaveProperty('billing_country');
    } else {
      await waitFor(() => expect(screenText()).toContain(MISSING));
      expect(payments()).toHaveLength(0);
    }
  });

  it.each(PHONE_CHANGES)('not told of %s (%s, confirmed %s): the server refuses the old one and it shows %s', async (_label, _phone, _confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    confirmedNow = code;
    await pay();
    await waitFor(() => expect(screenText()).toContain(code ? CHANGED : MISSING));
    expect(payments()).toHaveLength(1);
    await waitFor(() => field(code ? 'España' : 'Elige el país'));
    await pay();
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(2));
      expect(payments()[1]!.body).toMatchObject({ billing_country_shown: 'ES' });
    } else expect(payments()).toHaveLength(1);
  });

  it('keeps the country chosen by hand when the session changes', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('México'));
    await changeSession('+34600000001', true);
    await pay();
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX' });
  });

  it('keeps showing the country it sent while the session changes, and takes the new one after a failure', async () => {
    let fail!: () => void;
    backend.onFunction('create-netopia-payment-intent', async () => {
      await new Promise<void>((resolve) => { fail = resolve; });
      return json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 });
    });
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    act(() => getButton(tr('corporate.recharge_btn', { ns: 'rider' })).click());
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU' });
    await changeSession('+34600000001', true);
    field('Cuba');
    await act(async () => fail());
    await waitFor(() => field('España'));
  });

  const amount = () => getField(tr('corporate.recharge_amount_usd', { ns: 'rider' }));

  it.each([['100,50', 100.5], ['100.50', 100.5], ['10000', 10000]])('%s pays %s', async (typed, usd) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    await typeInto(amount(), typed);
    await pay();
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: usd, corporate_account_id: COMPANY.id });
  });

  it.each(['100abc', '1e3', '10,000', '10000,99', '99'])('%s opens no payment, and says the range', async (typed) => {
    await open('+5350000001');
    await waitFor(() => field('Cuba'));
    await typeInto(amount(), typed);
    await pay();
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith('Error', expect.stringContaining('$100')));
    expect(payments()).toHaveLength(0);
  });

  it('pays with the country the administrator chooses', async () => {
    await open('+5350000001');
    await press(field('Cuba'));
    await press(getButton('México'));
    await pay();
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX', corporate_account_id: COMPANY.id });
  });

  it.each([['no phone', null, {}], ...UNPROVED] as const)('is asked for with %s', async (_label, phone, how) => {
    await open(phone, how);
    await pay();
    expect(screenText()).toContain(MISSING);
    expect(payments()).toHaveLength(0);
  });
});
