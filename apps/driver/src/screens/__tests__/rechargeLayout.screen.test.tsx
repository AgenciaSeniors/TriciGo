// TG-104 R1-02 / R1-03: Recargar sat inside a padded Screen (20 pt) and its
// ScrollView added 16 more, so the form and the success card started at 36 pt.
// The ScrollView also added the top inset that Screen had already applied, so the
// header line sat two insets down (102 pt with a 47 pt inset). Both states: one
// 20 pt margin and the header line SCREEN_HEADER_TOP under the safe area.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { headerTop, sideMargin } from '@tricigo/screen-test/brand-layout';
import { setSafeAreaInsets } from '@tricigo/screen-test/safe-area';
import { SCREEN_HEADER_TOP } from '@tricigo/theme';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import RechargeScreen from '../../../app/wallet/recharge';

vi.mock('react-native', async (original) =>
  (await import('@tricigo/screen-test/brand-layout')).recordClassNames(await original<Record<string, unknown>>()));
vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));
// NETOPIA's hosted page is not drawn: the intent comes back with a link and the
// poll says the payment went through, as after a real card payment.
vi.mock('@tricigo/api/services/payment', async (importOriginal) => {
  const actual = await importOriginal<{ paymentService: object }>();
  return {
    ...actual,
    paymentService: {
      ...actual.paymentService,
      createRechargeIntent: vi.fn(async () => ({
        intentId: 'pi000000-0000-4000-8000-000000000001',
        redirectUrl: 'https://secure.netopia.example/pay',
        chargeUsd: 20.6,
        amountCupCredited: 10000,
      })),
      pollIntentStatus: vi.fn(async () => ({ status: 'completed' })),
    },
  };
});

const DRIVER = 'd0000000-0000-4000-8000-000000000001';
const PROFILE = 'dp000000-0000-4000-8000-000000000001';
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{
    id: 'rate-1', source: 'eltoque_api', usd_cup_rate: 695, fetched_at: new Date().toISOString(), is_current: true,
  }]));
  // The confirmed phone gives the country of the card (TG-491); without one the page asks for it.
  await backend.signIn({ id: DRIVER, phone: '+5350000002' });
  useAuthStore.setState({ user: { id: DRIVER } as never, isAuthenticated: true });
  useDriverStore.setState({ profile: { id: PROFILE, user_id: DRIVER } as never });
});

describe.each([0, 47, 59])('driver recharge layout with a %i pt top inset', (top) => {
  it('the form and the success view: header line and content on one margin', async () => {
    setSafeAreaInsets({ top, bottom: 34 });
    await renderScreen(RechargeScreen);
    const amount = await waitFor(() => getByText('20 USD'), 3000);

    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton('Volver'))).toBe(20);
    expect(sideMargin(getByText('Selecciona o ingresa el monto que deseas recargar.'))).toBe(20);

    // Under the list (TG-491), on the same margin.
    expect(sideMargin(getButton('Pagar con tarjeta'))).toBe(20);

    await press(amount);
    await waitFor(() => getButton('País de la tarjeta: Cuba'), 3000);
    await press(getButton('Pagar con tarjeta'));
    const done = await waitFor(() => getByText('¡Recarga exitosa!'), 3000);

    expect(headerTop()).toBe(top + SCREEN_HEADER_TOP);
    expect(sideMargin(getButton('Volver'))).toBe(20);
    // The success card (its 24 pt padding is the card's own, not the page's).
    const card = done.parentElement as HTMLElement;
    expect(sideMargin(card)).toBe(20);
  }, 30_000);
});
