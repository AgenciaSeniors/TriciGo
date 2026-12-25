// ============================================================
// "País de la tarjeta" before paying in the driver app (TG-491): NETOPIA was told "București, Romania"
// for everybody.
// ============================================================
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

import { useAuthStore } from '@/stores/auth.store';
import RechargeScreen from '../../../app/wallet/recharge';

const USER = '22222222-2222-4222-8222-222222222222';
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
  beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}); });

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
    await typeInto(getField('Escribe el nombre del país'), 'eeuu');
    await press(getButton('Estados Unidos'));
    field('Estados Unidos');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(payments()).toHaveLength(1));
    expect(payments()[0]!.body).toMatchObject({ billing_country: 'US' });
  });

  it('is asked for with no phone: says so and sends nothing', async () => {
    await open(null);
    await press(getButton('Pagar con tarjeta'));
    expect(screenText()).toContain('Elige el país de la tarjeta.');
    expect(payments()).toHaveLength(0);
  });
});
