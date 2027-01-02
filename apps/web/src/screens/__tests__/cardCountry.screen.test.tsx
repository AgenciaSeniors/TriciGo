// ============================================================
// "País de la tarjeta" on tricigo.com (TG-491): NETOPIA was told "București, Romania" for everybody.
//
// The person who pays says the country. With an account it starts with the one of the phone it confirmed; on
// /recargar nobody's does, because the only phone on the page is of the person who receives.
// ============================================================
import { act, createElement, useState, type AnchorHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { useCardCountry } from '@tricigo/utils/cardCountry';
import i18n from 'i18next';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  usePathname: () => '/wallet',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('next/link', () => ({ default: (props: AnchorHTMLAttributes<HTMLAnchorElement>) => <a {...props} /> }));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: null, isAuthenticated: false, isLoading: false }) }));

import CorporatePage from '@/app/profile/corporate/page';
import RechargePage from '@/app/recargar/page';
import WalletPage from '@/app/wallet/page';

const USER = '11111111-1111-4111-8111-111111111111';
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
const country = () => document.querySelector<HTMLSelectElement>('select[autocomplete="billing country"]')!;
const chosen = () => country().selectedOptions[0]?.textContent;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.history.replaceState({}, '', '/wallet');
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  // /recargar is behind a flag.
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  const account = { id: '22222222-2222-4222-8222-222222222222', user_id: USER, account_type: 'customer_cash', balance: 0, held_balance: 0 };
  backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(account.id));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
  backend.onPath('/rest/v1/corporate_employees', (req) => restRowsResponse(req, [{ id: 'e-1', role: 'admin', corporate_account_id: COMPANY.id, corporate_accounts: COMPANY }]));
  backend.onPath('/rest/v1/corporate_accounts', (req) => restRowsResponse(req, [COMPANY]));
  backend.onPath('/rest/v1/rpc/get_corporate_balance', () => json([{ available: 1000, held: 0 }]));
  backend.onPath('/rest/v1/rpc/get_corporate_employees', () => json([]));
  confirmedNow = undefined;
  backend.onFunction('create-netopia-payment-intent', answerPayment);
  backend.onFunction('create-netopia-recharge-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
  backend.onFunction('resolve-recharge-recipient', () => json({ found: true, fullName: 'María P.' }));
});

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
/** The payment stays being opened until the test gives the answer: NETOPIA failed, or 422 with a country. */
const ENDINGS = [['the new one after a failure', null], ['the one of the server after a refusal', 'ES']] as const;
function holdTheAnswer() {
  let give!: (country: string | null) => void;
  backend.onFunction('create-netopia-payment-intent', async () => {
    const refusedWith = await new Promise<string | null>((resolve) => { give = resolve; });
    return refusedWith
      ? json({ ok: false, error: 'billing_country_required', detail: 'x', country: refusedWith }, { status: 422 })
      : json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 });
  });
  return (refusedWith: string | null) => act(async () => { give(refusedWith); await new Promise((resolve) => setTimeout(resolve, 30)); });
}
afterEach(async () => {
  vi.restoreAllMocks();
  await i18n.changeLanguage('es');
});

describe('/wallet', { timeout: 30_000 }, () => {
  async function open(phone: string | null, phoneConfirmed = true) {
    await backend.signIn({ id: USER, phone, phoneConfirmed });
    await renderScreen(WalletPage);
    await typeInto(await waitFor(() => getField('Monto de recarga en USD')), '50');
  }

  it.each([['+5350000001', 'Cuba', 'CU'], ['+12025550140', 'Estados Unidos', 'US'], ['+59899123456', 'Uruguay', 'UY']])('starts with the country of the phone %s and pays with it', async (phone, name, code) => {
    await open(phone);
    await waitFor(() => expect(chosen()).toBe(name));
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ amount_usd: 50, billing_country_shown: code });
  });

  it.each(PHONE_CHANGES)('told of %s (%s, confirmed %s): it shows and pays with %s', async (_label, phone, confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await changeSession(phone, confirmed);
    confirmedNow = code;
    await waitFor(() => expect(chosen()).toBe(code ? 'España' : 'Elige el país'));
    await press(getButton('Continuar al pago'));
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
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    confirmedNow = code;
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(screenText()).toContain(code ? CHANGED : MISSING));
    expect(payments()).toHaveLength(1);
    await waitFor(() => expect(chosen()).toBe(code ? 'España' : 'Elige el país'));
    expect(document.activeElement).toBe(country());
    // As a tap does.
    act(() => getButton('Continuar al pago').focus());
    await press(getButton('Continuar al pago'));
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(2));
      expect(payments()[1]!.body).toMatchObject({ billing_country_shown: 'ES' });
      // This time it failed for something else: the notice about the country is gone, and it does not take the focus.
      await waitFor(() => expect(country().disabled).toBe(false));
      expect(screenText()).not.toContain(CHANGED);
      expect(document.activeElement).not.toBe(country());
    } else expect(payments()).toHaveLength(1);
  });

  it('keeps the country chosen by hand when the session changes', async () => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await selectOption(country(), 'MX');
    await changeSession('+34600000001', true);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX' });
  });

  it('pays with the one the person changes it to', async () => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await selectOption(country(), 'ES');
    expect(chosen()).toBe('España');
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'ES' });
  });

  // Codex, F1: the page works out the fingerprint of the device before it sends the payment, and in that time the
  // country could still be changed: the page said Mexico and NETOPIA was told Spain.
  it('does not let the country change while the payment is being opened', async () => {
    let finish!: () => void;
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (...args) => {
      await new Promise<void>((resolve) => { finish = resolve; });
      return digest(...args);
    });
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await selectOption(country(), 'ES');
    expect(country().disabled).toBe(false);
    await press(getButton('Continuar al pago'));
    expect(payments()).toHaveLength(0);
    expect(country().disabled).toBe(true);
    expect(chosen()).toBe('España');
    await act(async () => finish());
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'ES' });
    // It did not open: it can be changed and paid again.
    await waitFor(() => expect(country().disabled).toBe(false));
  });

  it.each(ENDINGS)('shows the country it sent when the session changes meanwhile, and %s', async (_label, refusedWith) => {
    const answer = holdTheAnswer();
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    act(() => getButton('Continuar al pago').click());
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU' });
    await changeSession('+34600000001', true);
    expect(country().disabled).toBe(true);
    expect(chosen()).toBe('Cuba');
    await answer(refusedWith);
    await waitFor(() => expect(country().disabled).toBe(false));
    expect(chosen()).toBe('España');
    if (refusedWith) expect(screenText()).toContain(CHANGED);
    else expect(screenText()).not.toContain(CHANGED);
  });

  it('asks for it when nobody proved the phone of the account', async () => {
    await open('+12025550140', false);
    await press(getButton('Continuar al pago'));
    expect(screenText()).toContain(MISSING);
    expect(chosen()).toBe('Elige el país');
    expect(payments()).toHaveLength(0);
  });

  it('asks for it when the account has no phone: says so at the field and sends nothing', async () => {
    await open(null);
    expect(chosen()).toBe('Elige el país');
    expect(screenText()).not.toContain(MISSING);
    await press(getButton('Continuar al pago'));
    expect(screenText()).toContain(MISSING);
    expect(document.activeElement).toBe(country());
    expect(country().getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(country().getAttribute('aria-describedby')!.split(' ')[1]!)?.textContent).toBe(MISSING);
    expect(payments()).toHaveLength(0);
    await selectOption(country(), 'MX');
    expect(screenText()).not.toContain(MISSING);
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX' });
  });
});

const noChanges = () => () => {};
// Every screen that asks uses this hook, in the web and in the apps.
describe('a session that answers late', () => {
  /** The reads of the phone, in the order they were asked: the test answers each one when it wants. */
  async function mount() {
    const answers: ((phone: string | null) => void)[] = [];
    const confirmedPhone = () => new Promise<string | null>((resolve) => { answers.push(resolve); });
    let changed = () => {};
    const onSessionChange = (listener: () => void) => { changed = listener; return () => {}; };
    let card!: ReturnType<typeof useCardCountry>;
    function Recharge() {
      card = useCardCountry('ana', confirmedPhone, onSessionChange, false);
      return createElement('p', null, card.country ?? 'none');
    }
    await renderScreen(Recharge);
    return { answer: (i: number, phone: string | null) => act(async () => answers[i]!(phone)), change: () => act(async () => changed()), card: () => card };
  }

  it('does not bring back the phone it had before', async () => {
    const { answer, change } = await mount();
    await change();
    await answer(1, '+34600000001');
    expect(screenText()).toBe('ES');
    await answer(0, '+5350000001');
    expect(screenText()).toBe('ES');
  });

  it('does not change a country chosen by hand, nor what is sent', async () => {
    const { answer, change, card } = await mount();
    await act(async () => card().choose('MX'));
    await answer(0, '+5350000001');
    await change();
    await answer(1, '+34600000001');
    expect(screenText()).toBe('MX');
    expect(card().payment).toEqual({ billingCountry: 'MX' });
  });

  it('does not take away what the server answered after that read was asked', async () => {
    const { answer, change, card } = await mount();
    await answer(0, '+5350000001');
    await change();
    await act(async () => card().refused('UY'));
    await answer(1, '+34600000001');
    expect(card()).toMatchObject({ country: 'UY', payment: { billingCountryShown: 'UY' }, changed: true });
    // A renewed token with the phone of that read says nothing new either.
    await change();
    await answer(2, '+34600000001');
    expect(card()).toMatchObject({ country: 'UY', changed: true });
    // A phone the session says from then on is newer.
    await change();
    await answer(3, '+12025550140');
    expect(card()).toMatchObject({ country: 'US', payment: { billingCountryShown: 'US' }, changed: false });
  });
});

describe('what the server answers of the country', () => {
  async function mount(phone: string | null) {
    let now = phone;
    let changed = () => {};
    let card!: ReturnType<typeof useCardCountry>;
    const confirmedPhone = async () => now;
    const onSessionChange = (listener: () => void) => { changed = listener; return () => {}; };
    function Recharge() {
      card = useCardCountry('ana', confirmedPhone, onSessionChange, false);
      return createElement('p', null, card.country ?? 'none');
    }
    await renderScreen(Recharge);
    return { card: () => card, session: (next: string | null) => act(async () => { now = next; changed(); }) };
  }

  it('is what it shows, until the session of this device says another phone', async () => {
    const { card, session } = await mount('+34600000001');
    expect(card()).toMatchObject({ payment: { billingCountryShown: 'ES' }, changed: false });
    await act(async () => card().refused('CU'));
    expect(card()).toMatchObject({ country: 'CU', payment: { billingCountryShown: 'CU' }, changed: true });
    // A renewed token with the same old phone does not bring Spain back.
    await session('+34600000001');
    expect(card().country).toBe('CU');
    await session('+59899123456');
    expect(card()).toMatchObject({ country: 'UY', changed: false });
  });

  it('does not come back when the session says the first phone again after another one', async () => {
    const { card, session } = await mount('+5350000001');
    await act(async () => card().refused('UY'));
    expect(card()).toMatchObject({ country: 'UY', changed: true });
    await session('+34600000001');
    expect(card()).toMatchObject({ country: 'ES', changed: false });
    await session('+5350000001');
    expect(card()).toMatchObject({ country: 'CU', payment: { billingCountryShown: 'CU' }, changed: false });
  });

  it('stays when the session could not be read for a moment', async () => {
    const { card, session } = await mount('+5350000001');
    await act(async () => card().refused('UY'));
    await session(null);
    await session('+5350000001');
    expect(card()).toMatchObject({ country: 'UY', changed: true });
  });

  it('is asked for when there is none', async () => {
    const { card } = await mount('+34600000001');
    await act(async () => card().refused(null));
    expect(card()).toMatchObject({ country: null, payment: null, changed: false });
    await act(async () => card().choose('MX'));
    expect(card().payment).toEqual({ billingCountry: 'MX' });
  });

  it('does not write over a country chosen while it answered', async () => {
    const { card } = await mount('+34600000001');
    const { refused } = card();
    await act(async () => card().choose('MX'));
    await act(async () => refused('CU'));
    expect(card()).toMatchObject({ country: 'MX', payment: { billingCountry: 'MX' }, changed: false });
  });
});

// The country a person sees while they pay is the one that was sent, whatever the session says meanwhile.
describe('while a payment is being opened', () => {
  async function mount() {
    let now = '+5350000001';
    let changed = () => {};
    let card!: ReturnType<typeof useCardCountry>;
    let setPaying: (paying: boolean) => void = () => {};
    const confirmedPhone = async () => now;
    const onSessionChange = (listener: () => void) => { changed = listener; return () => {}; };
    function Recharge() {
      const [paying, set] = useState(false);
      setPaying = set;
      card = useCardCountry('ana', confirmedPhone, onSessionChange, paying);
      return createElement('p', null, card.country ?? 'none');
    }
    await renderScreen(Recharge);
    expect(card.country).toBe('CU');
    // What the screen keeps of the moment it was pressed.
    const { refused } = card;
    await act(async () => setPaying(true));
    return {
      card: () => card,
      refused,
      session: (next: string) => act(async () => { now = next; changed(); }),
      pay: () => act(async () => setPaying(true)),
      end: (also: () => void = () => {}) => act(async () => { also(); setPaying(false); }),
    };
  }

  it('keeps the one that was sent, and takes the new phone when it ends', async () => {
    const { card, session, end } = await mount();
    await session('+34600000001');
    expect(card()).toMatchObject({ country: 'CU', payment: { billingCountryShown: 'CU' } });
    await end();
    expect(card()).toMatchObject({ country: 'ES', payment: { billingCountryShown: 'ES' }, changed: false });
  });

  it.each([['the same country', 'ES'], ['another one', 'UY']])('shows what the server answered when the session had said %s', async (_label, code) => {
    const { card, refused, session, end } = await mount();
    await session('+34600000001');
    await end(() => refused(code));
    expect(card()).toMatchObject({ country: code, payment: { billingCountryShown: code }, changed: true });
    await session('+12025550140');
    expect(card()).toMatchObject({ country: 'US', changed: false });
  });

  it('keeps what the server had answered, and lets it go at the end when the session said another phone meanwhile', async () => {
    const { card, refused, pay, session, end } = await mount();
    await end(() => refused('UY'));
    await pay();
    await session('+34600000001');
    await session('+5350000001');
    expect(card()).toMatchObject({ country: 'UY', payment: { billingCountryShown: 'UY' } });
    await end();
    expect(card()).toMatchObject({ country: 'CU', payment: { billingCountryShown: 'CU' }, changed: false });
  });
});

describe('two accounts on the same phone', () => {
  it('does not offer the second one the country the first one chose', async () => {
    const phones: Record<string, string | null> = { ana: '+5350000001', beto: '+12025550140', caro: null };
    const confirmedPhone = async (id: string) => {
      if (!(id in phones)) throw new Error('no session');
      return phones[id]!;
    };
    let enter: (account: { id: string | null }) => void = () => {};
    function Recharge() {
      const [account, setAccount] = useState<{ id: string | null }>({ id: 'ana' });
      enter = setAccount;
      const { country: card, choose } = useCardCountry(account.id, confirmedPhone, noChanges, false);
      return createElement('button', { onClick: () => choose('ES') }, card ?? 'none');
    }
    await renderScreen(Recharge);
    const as = (id: string | null) => act(async () => enter({ id }));
    expect(screenText()).toBe('CU');
    await press(getButton('CU'));
    expect(screenText()).toBe('ES');
    await as(null);
    expect(screenText()).toBe('none');
    await as('beto');
    expect(screenText()).toBe('US');
    await as('caro');
    expect(screenText()).toBe('none');
    await as('dora');
    expect(screenText()).toBe('none');
  });

  it('a notice of the first one that was already on its way does not take the country of the second one', async () => {
    const phones: Record<string, string> = { ana: '+5350000001', beto: '+12025550140' };
    let session = 'ana';
    // As authService does: the phone of an account that is no longer the one of the session is nobody's.
    const confirmedPhone = async (id: string) => (id === session ? phones[id]! : null);
    const listeners: (() => void)[] = [];
    const onSessionChange = (listener: () => void) => { listeners.push(listener); return () => {}; };
    let enter: (id: string) => void = () => {};
    function Recharge() {
      const [account, setAccount] = useState('ana');
      enter = setAccount;
      return createElement('p', null, useCardCountry(account, confirmedPhone, onSessionChange, false).country ?? 'none');
    }
    await renderScreen(Recharge);
    expect(screenText()).toBe('CU');
    session = 'beto';
    await act(async () => enter('beto'));
    expect(screenText()).toBe('US');
    await act(async () => listeners[0]!());
    expect(screenText()).toBe('US');
  });
});

describe('/profile/corporate', { timeout: 30_000 }, () => {
  async function open(phone: string | null) {
    await backend.signIn({ id: USER, phone });
    await renderScreen(CorporatePage);
    await press(await waitFor(() => getButton(i18n.t('web:corporate_recharge_btn'))));
    await typeInto(document.getElementById(`recharge-${COMPANY.id}`) as HTMLInputElement, '100');
  }

  it('pays with the country of the card of the administrator', async () => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await selectOption(country(), 'PA');
    await press(getButton(i18n.t('web:account.company_pay')));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ corporate_account_id: COMPANY.id, amount_usd: 100, billing_country: 'PA' });
  });

  it.each(PHONE_CHANGES)('told of %s (%s, confirmed %s): it shows and pays with %s', async (_label, phone, confirmed, code) => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await changeSession(phone, confirmed);
    confirmedNow = code;
    await waitFor(() => expect(chosen()).toBe(code ? 'España' : 'Elige el país'));
    await press(getButton(i18n.t('web:account.company_pay')));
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
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    confirmedNow = code;
    await press(getButton(i18n.t('web:account.company_pay')));
    await waitFor(() => expect(screenText()).toContain(code ? CHANGED : MISSING));
    expect(payments()).toHaveLength(1);
    await waitFor(() => expect(chosen()).toBe(code ? 'España' : 'Elige el país'));
    expect(document.activeElement).toBe(country());
    await press(getButton(i18n.t('web:account.company_pay')));
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(2));
      expect(payments()[1]!.body).toMatchObject({ billing_country_shown: 'ES' });
    } else expect(payments()).toHaveLength(1);
  });

  it('keeps the country chosen by hand when the session changes', async () => {
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    await selectOption(country(), 'MX');
    await changeSession('+34600000001', true);
    await press(getButton(i18n.t('web:account.company_pay')));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'MX' });
  });

  it.each(ENDINGS)('shows the country it sent when the session changes meanwhile, and %s', async (_label, refusedWith) => {
    const answer = holdTheAnswer();
    await open('+5350000001');
    await waitFor(() => expect(chosen()).toBe('Cuba'));
    act(() => getButton(i18n.t('web:account.company_pay')).click());
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU' });
    await changeSession('+34600000001', true);
    expect(country().disabled).toBe(true);
    expect(chosen()).toBe('Cuba');
    await answer(refusedWith);
    await waitFor(() => expect(country().disabled).toBe(false));
    expect(chosen()).toBe('España');
    if (refusedWith) expect(screenText()).toContain(CHANGED);
    else expect(screenText()).not.toContain(CHANGED);
  });

  it('asks for it with no phone', async () => {
    await open(null);
    await press(getButton(i18n.t('web:account.company_pay')));
    expect(screenText()).toContain(MISSING);
    expect(document.activeElement).toBe(country());
    expect(payments()).toHaveLength(0);
  });
});

describe('/recargar', { timeout: 30_000 }, () => {
  const sent = () => backend.calls('create-netopia-recharge-intent');
  async function fill() {
    // Signed in with a Cuban phone, and the person who receives has another one: neither is the payer's card.
    await backend.signIn({ id: USER, phone: '+5350000001' });
    await renderScreen(RechargePage);
    await waitFor(() => getButton('Realizar pago'));
    await typeInto(getField('Teléfono del usuario a recargar'), '55550100');
    await waitFor(() => expect(screenText()).toContain('Recargando a: María P.'));
    await typeInto(getField('Monto a recargar (USD)'), '50');
    await typeInto(getField('Tu nombre'), 'Ana Díaz');
    await typeInto(getField('Tu email (para el comprobante)'), 'ana@example.com');
    await typeInto(getField('Tu teléfono'), '+1 305 555 0123');
  }

  it('starts with none, and does not pay until the payer chooses it', async () => {
    await fill();
    expect(chosen()).toBe('Elige el país');
    await press(getButton('Realizar pago'));
    expect(screenText()).toContain(MISSING);
    expect(document.activeElement).toBe(country());
    expect(sent()).toHaveLength(0);

    await selectOption(country(), 'US');
    expect(screenText()).not.toContain(MISSING);
    await press(getButton('Realizar pago'));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.body).toMatchObject({ phone: '+5355550100', payer_name: 'Ana Díaz', payer_phone: '+13055550123', billing_country: 'US' });
  });

  // Without it, NETOPIA's page stops to ask for it, in Romanian.
  it('asks for the phone of who pays, with the code of the country, and does not pay without it', async () => {
    await fill();
    await selectOption(country(), 'US');
    // The third is a mobile of Panama, which would become a Cuban one; the last has more digits than NETOPIA takes.
    for (const wrong of ['', '305 555 0123', '6612 3456', '+1 305', '+53 7 555 012', '+1 305 555 0123 4567']) {
      await typeInto(getField('Tu teléfono'), wrong);
      await press(getButton('Realizar pago'));
      expect(screenText()).toContain('Escribe tu número con el + y el código de tu país');
      expect(document.activeElement).toBe(getField('Tu teléfono'));
    }
    expect(sent()).toHaveLength(0);
  });

  // The rule of a contact leaves Cuban landlines out, because it has to get an SMS. This one does not.
  it.each([['+53 7 555 0123', '+5375550123'], ['+53 5555 0100', '+5355550100'], ['+507 6612-3456', '+50766123456']])('pays with %s', async (typed, phone) => {
    await fill();
    await selectOption(country(), 'US');
    await typeInto(getField('Tu teléfono'), typed);
    await press(getButton('Realizar pago'));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]!.body).toMatchObject({ payer_phone: phone });
  });

  it('does not ask for it when Stripe takes the payment', async () => {
    backend.onPath('/rest/v1/platform_config', (req) => restRowsResponse(req, [{ value: 'stripe' }]));
    backend.onFunction('create-stripe-recharge-intent', () => json({ ok: false, error: 'stripe_error' }, { status: 502 }));
    await renderScreen(RechargePage);
    await waitFor(() => expect(screenText()).toContain('Stripe'));
    expect(document.getElementById('rec-tel')).toBeNull();
  });

  it('does not let the country change while the payment is being opened', async () => {
    let answer!: () => void;
    backend.onFunction('create-netopia-recharge-intent', async () => {
      await new Promise<void>((resolve) => { answer = resolve; });
      return json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 });
    });
    await fill();
    await selectOption(country(), 'US');
    expect(country().disabled).toBe(false);
    // Not awaited to its end: the server has not answered.
    act(() => getButton('Realizar pago').click());
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(country().disabled).toBe(true);
    expect(chosen()).toBe('Estados Unidos');
    await act(async () => answer());
    await waitFor(() => expect(country().disabled).toBe(false));
  });

  // The server answers in Spanish, in English or with what NETOPIA said: none of that reaches who pays (TG-491).
  it.each([
    ['netopia_error', 502, '{"code":"51","message":"Invalid merchant"}', 'web:recharge.error'],
    ['not_configured', 503, 'NETOPIA live credentials not set', 'web:recharge.error'],
    ['fx_unavailable', 503, 'Tipo de cambio no disponible', 'common:errors.recharge_rate_unavailable'],
    ['recipient_not_found', 404, 'Este número no es usuario de TriciGo.', 'web:recharge.recipient_not_found'],
    ['recipient_wallet_frozen', 409, 'La billetera del destinatario está suspendida.', 'web:recharge.error_recipient_frozen'],
  ])('says why the payment did not start in the language of who pays: %s', async (error, status, detail, key) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    backend.onFunction('create-netopia-recharge-intent', () => json({ ok: false, error, detail }, { status }));
    await fill();
    await selectOption(country(), 'US');
    await press(getButton('Realizar pago'));
    await waitFor(() => expect(screenText()).toContain(i18n.t(key)));
    await act(async () => { await i18n.changeLanguage('en'); });
    await press(getButton(i18n.t('web:recharge.pay')));
    await waitFor(() => expect(screenText()).toContain(i18n.t(key)));
    expect(i18n.t(key)).not.toBe(i18n.t(key, { lng: 'es' }));
    expect(screenText()).not.toContain(detail);
  });

  it('offers the common countries first and then all of them, by name', async () => {
    await renderScreen(RechargePage);
    await waitFor(() => getButton('Realizar pago'));
    const groups = [...country().querySelectorAll('optgroup')];
    expect(groups.map((group) => group.label)).toEqual(['Países frecuentes', 'Todos los países']);
    expect([...groups[0]!.querySelectorAll('option')].map((option) => option.textContent)).toEqual(
      ['Cuba', 'Estados Unidos', 'España', 'México', 'Brasil', 'Italia', 'Canadá', 'Uruguay']);
    expect(groups[1]!.querySelectorAll('option')).toHaveLength(243);
    expect(document.querySelector('label[for="rec-country"]')?.textContent).toBe('País de la tarjeta');
  });
});
