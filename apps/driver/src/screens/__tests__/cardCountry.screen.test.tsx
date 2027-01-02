// ============================================================
// "País de la tarjeta" before paying in the driver app (TG-491): NETOPIA was told "București, Romania"
// for everybody.
// ============================================================
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { fakeKeyboard, KEYBOARD_HEIGHT } from '@tricigo/screen-test/android-keyboard';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';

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

const USER = '22222222-2222-4222-8222-222222222222';
let backend: FakeSupabase;
const payments = () => backend.calls('create-netopia-payment-intent');
const field = (name: string) => getButton(`País de la tarjeta: ${name}`);
const MISSING = 'Elige el país de la tarjeta.';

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

/** `profile` is users.phone, which its owner writes and proves nothing (00599); `phone` is the one of the session. */
async function open(phone: string | null, { confirmed = true, profile = phone }: { confirmed?: boolean; profile?: string | null } = {}) {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  confirmedNow = undefined;
  backend.onFunction('create-netopia-payment-intent', answerPayment);
  await backend.signIn({ id: USER, phone, phoneConfirmed: confirmed });
  useAuthStore.getState().setUser({ id: USER, phone: profile, full_name: 'Luis', role: 'driver', is_active: true } as never);
  await renderScreen(RechargeScreen);
  await typeInto(await waitFor(() => getField('Monto personalizado (USD)')), '50');
}

describe('the recharge of the driver', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('starts with the country of the phone and pays with it', async () => {
    await open('+5350000002');
    field('Cuba');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU', recharge_type: 'tricicoin', amount_usd: 50 });
  });

  it.each([
    ['a phone only in the profile', null, { profile: '+12025550140' }],
    ['a phone of the session that nobody confirmed', '+12025550140', { confirmed: false }],
  ] as const)('asks for it with %s', async (_label, phone, how) => {
    await open(phone, how);
    field('Elige el país');
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain('Elige el país de la tarjeta.');
    expect(payments()).toHaveLength(0);
  });

  it('starts with the confirmed phone, not with another one of the profile', async () => {
    await open('+5350000002', { profile: '+12025550140' });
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

  it('keeps showing the country it sent while the session changes, and takes the new one after a failure', async () => {
    await open('+5350000001');
    let fail!: () => void;
    backend.onFunction('create-netopia-payment-intent', async () => {
      await new Promise<void>((resolve) => { fail = resolve; });
      return json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 });
    });
    await waitFor(() => field('Cuba'));
    act(() => getButton('Pagar con tarjeta').click());
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country_shown: 'CU' });
    await changeSession('+34600000001', true);
    field('Cuba');
    await act(async () => fail());
    await waitFor(() => field('España'));
  });

  it('pays with the one the driver changes it to', async () => {
    await open('+5350000002');
    await press(field('Cuba'));
    await typeInto(getField('Escribe el país'), 'eeuu');
    await press(getButton('Estados Unidos'));
    field('Estados Unidos');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'US' });
  });

  it('is asked for with no phone: says so at the field, goes to it and sends nothing', async () => {
    await open(null);
    // The button is always in view, and the field can be above or below what the form shows.
    // jsdom has no layout: the field starts 510 points down the form.
    Object.defineProperty(document.querySelector('[data-testid="recharge-country"]'), 'offsetTop', { value: 510 });
    const scrollTo = vi.spyOn(document.querySelector<HTMLElement>('[data-testid="recharge-form"]')!, 'scrollTo').mockImplementation(() => {});
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain('Elige el país de la tarjeta.');
    await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 498, animated: true }));
    expect(payments()).toHaveLength(0);
  });

  it('says what to type in a text that wraps, and not inside the field, where large text is cut', async () => {
    await open('+5350000002');
    await press(field('Cuba'));
    expect(getField('Escribe el país').getAttribute('placeholder')).toBeNull();
    getByText('Escribe el país');
  });

  // The country pushed it below the edge of a phone 800 high.
  it('keeps "Pagar con tarjeta" in view: under the form, above the keyboard and not at the end', async () => {
    const keyboard = fakeKeyboard();
    onTestFinished(keyboard.restore);
    await open('+5350000002');
    const footer = getButton('Pagar con tarjeta').closest<HTMLElement>('[data-testid="recharge-footer"]')!;
    const form = document.querySelector<HTMLElement>('[data-testid="recharge-form"]')!;
    expect(form.contains(field('Cuba'))).toBe(true);
    expect(form.contains(footer)).toBe(false);
    // One after the other in the view that the keyboard makes shorter.
    expect(footer.parentElement).toBe(form.parentElement);
    await keyboard.open(getField('Monto personalizado (USD)'));
    expect(footer.parentElement!.style.paddingBottom).toBe(`${KEYBOARD_HEIGHT}px`);
  });
});
