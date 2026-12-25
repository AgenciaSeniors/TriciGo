// ============================================================
// "País de la tarjeta" before paying in the driver app (TG-491): NETOPIA was told "București, Romania"
// for everybody.
// ============================================================
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keyboard } from 'react-native';
import { getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';

const USER = '22222222-2222-4222-8222-222222222222';
const keyboard = new Map<string, Set<(event: unknown) => void>>();
let backend: FakeSupabase;
const payments = () => backend.calls('create-netopia-payment-intent');
const field = (name: string) => getButton(`País de la tarjeta: ${name}`);

async function open(phone: string | null) {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'netopia_error', detail: 'x' }, { status: 502 }));
  await backend.signIn({ id: USER, phone });
  useAuthStore.getState().setUser({ id: USER, phone, full_name: 'Luis', role: 'driver', is_active: true } as never);
  await renderScreen(RechargeScreen);
  await typeInto(await waitFor(() => getField('Monto personalizado (USD)')), '50');
}

describe('the recharge of the driver', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    keyboard.clear();
    vi.spyOn(Keyboard, 'addListener').mockImplementation(((name: string, heard: (event: unknown) => void) => {
      const all = keyboard.get(name) ?? new Set();
      keyboard.set(name, all.add(heard));
      return { remove: () => all.delete(heard) };
    }) as never);
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('starts with the country of the phone and pays with it', async () => {
    await open('+5350000002');
    field('Cuba');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'CU', recharge_type: 'tricicoin', amount_usd: 50 });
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
    await open('+5350000002');
    const footer = getButton('Pagar con tarjeta').closest<HTMLElement>('[data-testid="recharge-footer"]')!;
    const form = document.querySelector<HTMLElement>('[data-testid="recharge-form"]')!;
    expect(form.contains(field('Cuba'))).toBe(true);
    expect(form.contains(footer)).toBe(false);
    // One after the other in the view that the keyboard makes shorter.
    expect(footer.parentElement).toBe(form.parentElement);
    await act(async () => keyboard.get('keyboardDidShow')?.forEach((shown) => shown({ endCoordinates: { height: 280 } })));
    expect(footer.parentElement!.style.paddingBottom).toBe('280px');
  });
});
