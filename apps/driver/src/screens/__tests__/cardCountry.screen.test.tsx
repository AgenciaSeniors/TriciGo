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

import { authService } from '@tricigo/api';
import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';

const USER = '22222222-2222-4222-8222-222222222222';
let backend: FakeSupabase;
const payments = () => backend.calls('create-netopia-payment-intent');
const field = (name: string) => getButton(`País de la tarjeta: ${name}`);
const MISSING = 'Elige el país de la tarjeta.';

/**
 * With the screen open, the session changes its phone and is still of the same account. Each one also
 * without the notice of that change: what counts is what the session says when the person pays.
 */
const SESSION_CHANGES = ([
  ['no phone', null, true, null], ['a phone nobody confirmed', '+34600000001', false, null], ['another confirmed phone', '+34600000001', true, 'ES'],
] as const).flatMap((change) => [[...change, 'told'], [...change, 'not told']] as const);
/** Changes the session, before or after anybody listens. */
async function changeSession(phone: string | null, phoneConfirmed: boolean) {
  await act(async () => {
    await backend.signIn({ id: USER, phone, phoneConfirmed });
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}
const listenOnly = (notice: 'told' | 'not told') => { if (notice === 'not told') vi.spyOn(authService, 'onSessionChange').mockReturnValue(() => {}); };

/** `profile` is users.phone, which its owner writes and proves nothing (00599); `phone` is the one of the session. */
async function open(phone: string | null, { confirmed = true, profile = phone }: { confirmed?: boolean; profile?: string | null } = {}) {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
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
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'CU', recharge_type: 'tricicoin', amount_usd: 50 });
  });

  // What the screen starts with is sent as if the driver had chosen it.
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

  it.each(SESSION_CHANGES)('a session that now has %s (%s, confirmed %s) pays with %s, %s', async (_label, phone, confirmed, code, notice) => {
    listenOnly(notice);
    await open('+5350000001');
    field('Cuba');
    await changeSession(phone, confirmed);
    if (notice === 'told') field(code ? 'España' : 'Elige el país');
    await press(getButton('Pagar con tarjeta'));
    if (code) {
      await waitFor(() => expect(payments()).toHaveLength(1));
      expect(payments()[0]!.body).toMatchObject({ billing_country: code });
    } else {
      await waitFor(() => expect(screenText()).toContain(MISSING));
      field('Elige el país');
      expect(payments()).toHaveLength(0);
    }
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
