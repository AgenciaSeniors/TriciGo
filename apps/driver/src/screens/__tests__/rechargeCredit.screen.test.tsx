// ============================================================
// Driver recharge (app/wallet/recharge.tsx): how many CUP each amount gives (TG-111).
//
// The screen offered $20, $50, $100 and $200 and never said how many CUP of
// TriciCoin the driver receives. It now shows the estimate under each preset
// and for a typed amount, with the rate and the rounding the server uses
// (create-netopia-payment-intent: Math.round(amount_usd × current rate)). The
// server reads the rate again when the payment starts, so it is labelled as
// approximate. While the rate loads, or when it is missing, stale or the
// request fails, the screen shows no number at all: never a default rate.
// ============================================================

import { act } from 'react';
import { Alert, AppState, Linking } from 'react-native';
import Toast from 'react-native-toast-message';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { noteServerDate, resetServerClock } from '@tricigo/api/serverClock';
import { getButton, getField, press, queryAllByText, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  json,
  restRowsResponse,
  type FakeRequest,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import { useDriverStore } from '@/stores/driver.store';
import RechargeScreen from '../../../app/wallet/recharge';
import { router } from 'expo-router';
import { colors } from '@tricigo/theme';

const darkPageTertiary = (() => {
  const n = parseInt(colors.neutral[400].slice(1), 16);
  return `rgb(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
})();

vi.mock('@/components/NetopiaCheckout', () => ({
  useNetopiaCheckout: () => ({ present: vi.fn(), prewarm: vi.fn(), checkoutElement: null }),
  PaymentLoadingOverlay: () => null,
}));

const DRIVER = {
  id: '22222222-2222-4222-8222-222222222222',
  phone: '+5350000002',
  full_name: 'Conductor Prueba',
  role: 'driver',
  is_active: true,
} as const;

const AMOUNT_FIELD = 'Monto personalizado (USD)';
// Under the test's own 5 s, so a check that fails ends in its own test
// instead of leaving the wait running into the next one.
const WAIT = 2000;
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();

let backend: FakeSupabase;

function rateRow(usd_cup_rate: number | string, fetched_at = hoursAgo(1)) {
  return { id: 'rate-1', source: 'eltoque_api', usd_cup_rate, fetched_at, is_current: true, created_at: fetched_at };
}

/** platform_config.exchange_rate_max_age_hours, or no row. */
function maxAgeConfig(value: number | null) {
  backend.onPath('/rest/v1/platform_config', (req) =>
    restRowsResponse(req, value != null && req.path.includes('exchange_rate_max_age_hours') ? [{ value }] : []),
  );
}

function rateReads(): FakeRequest[] {
  return backend.requests.filter((r) => r.path.startsWith('/rest/v1/exchange_rates'));
}

function estimate(cup: string): string {
  return tr('wallet.recharge_credit_estimate', { ns: 'driver', cup });
}

const ESTIMATE_PREFIX = () => estimate('').trim().split(' ').slice(0, 2).join(' ');

function showsNoCredit() {
  const text = screenText();
  expect(text).not.toContain('elTOQUE');
  expect(text).not.toContain('≈');
  expect(text).not.toContain(ESTIMATE_PREFIX());
  expect(text).not.toContain('1 USD =');
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetServerClock();
});

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  maxAgeConfig(null);
  useAuthStore.getState().setUser(DRIVER as never);
  await backend.signIn(DRIVER);
});

describe('driver recharge: CUP for each amount', () => {
  it('shows how many commissions each preset covers under its CUP equivalent', async () => {
    useDriverStore.setState({ profile: { id: 'tg111-recharge-profile', user_id: DRIVER.id } as never });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695)]));
    backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
      id: 'ride-tg111-recharge', status: 'completed',
      ride_pricing_snapshots: [{ snapshot_type: 'final', commission_amount: 123 }],
    }]));
    await renderScreen(RechargeScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 113 viajes'), WAIT);
    for (const [cup, trips] of [['13,900', 113], ['34,750', 282], ['69,500', 565], ['139,000', 1130]] as const) {
      const line = queryAllByText(`≈ ${trips} viajes`);
      expect(line).toHaveLength(1);
      expect(line[0]!.previousElementSibling?.textContent).toBe(`≈ ${cup} CUP`);
    }
    await typeInto(getField(AMOUNT_FIELD), '25');
    expect(queryAllByText('≈ 141 viajes')[0]!.previousElementSibling?.textContent).toBe(estimate('17,375 CUP'));
  });

  it('shows the CUP under every preset, from the current rate', async () => {
    useDriverStore.setState({ profile: { id: 'tg111-empty-profile', user_id: DRIVER.id } as never });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695)]));
    await renderScreen(RechargeScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    for (const [usd, cup] of [[20, '13,900'], [50, '34,750'], [100, '69,500'], [200, '139,000']] as const) {
      const preset = getButton(`${usd} USD, recibes aprox. ${cup} CUP`);
      expect(preset.textContent).toContain(`${usd} USD`);
      expect(preset.textContent).toContain(`≈ ${cup} CUP`);
    }
    expect(screenText()).not.toMatch(/[$↗]/);
    expect(screenText()).not.toMatch(/≈ \d+ viajes/);
    // Only the current row is read, like the server.
    expect(rateReads()[0]!.path).toContain('is_current=eq.true');
  });

  it('a typed amount shows its CUP, rounded like the server, and the rate', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow('662.5')]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,250 CUP'), WAIT);

    await typeInto(getField(AMOUNT_FIELD), '20.01');

    // 20.01 × 662.5 = 13,256.625 → 13,257
    expect(screenText()).toContain(estimate('13,257 CUP'));
    expect(screenText()).toContain(tr('wallet.recharge_credit_rate_note', { ns: 'driver', rate: '662.5' }));

    // TG-100: the note sits on the fixed dark card (#1a1a2e). The light tertiary (#666666) was 2.97:1
    // there; the page's dark tertiary keeps it readable.
    const note = Array.from(document.querySelectorAll<HTMLElement>('*')).find(
      (el) => el.textContent === tr('wallet.recharge_credit_rate_note', { ns: 'driver', rate: '662.5' }) && !el.children.length,
    );
    expect(note && getComputedStyle(note).color).toBe(darkPageTertiary);
  });

  it('an amount the server would refuse (below $20) gets no CUP', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695)]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);

    await typeInto(getField(AMOUNT_FIELD), '5');

    expect(screenText()).toContain('Pagarás 5.50 USD (incluye 0.50 USD de comisión de servicio)');
    expect(screenText()).not.toContain(ESTIMATE_PREFIX());
  });

  it('respects the configured freshness window', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695, hoursAgo(30))]));
    maxAgeConfig(48);
    await renderScreen(RechargeScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
  });
});

// TG-489: elTOQUE's terms ask to be named as the source of its rate.
describe('driver recharge: the rate says it is from elTOQUE', () => {
  const source = () => tr('wallet.rate_source', { ns: 'common' });

  it('once, under the amounts, before and after one is chosen', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695)]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    expect(source()).toBe('Tasa informal de elTOQUE');
    expect(queryAllByText(source())).toHaveLength(1);
    const line = queryAllByText(source())[0]!;
    expect(getComputedStyle(line).color).toBe(darkPageTertiary);

    await typeInto(getField(AMOUNT_FIELD), '25');
    expect(screenText()).toContain('1 USD =');
    expect(queryAllByText(source())).toHaveLength(1);
  });

  it('not for a rate typed by an admin, nor without a rate', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [{ ...rateRow(695), source: 'manual' }]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    expect(screenText()).not.toContain(source());
  });
});

describe("driver recharge: the rate's age is measured on the server's clock", () => {
  it('a phone clock days behind still shows the CUP of a fresh rate', async () => {
    const serverNow = Date.now();
    backend.onPath('/rest/v1/exchange_rates', (req) =>
      restRowsResponse(req, [rateRow(695, new Date(serverNow - 3_600_000).toISOString())]),
    );
    // The phone reads ten days earlier; the app learns the server's time from
    // the Date header of its Supabase responses (serverClock.ts).
    vi.useFakeTimers({ toFake: ['Date'], now: serverNow - 10 * 86_400_000, shouldAdvanceTime: true });
    noteServerDate(new Date(serverNow).toUTCString());
    await renderScreen(RechargeScreen);

    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
  });
});

describe('driver recharge: no CUP without a usable rate', () => {
  it('R1 removes all estimates when the rate expires while the screen stays open', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-12T12:00:00Z') });
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695, hoursAgo(24 - 1 / 60))]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    await typeInto(getField(AMOUNT_FIELD), '20');
    expect(screenText()).toContain(estimate('13,900 CUP'));
    expect(screenText()).toContain('1 USD =');

    await act(async () => vi.advanceTimersByTimeAsync(120_000));

    showsNoCredit();
    expect(rateReads()).toHaveLength(1);
  });

  it('while the rate loads, nothing; then the CUP appear', async () => {
    let answer: (r: Response) => void = () => {};
    backend.onPath('/rest/v1/exchange_rates', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await renderScreen(RechargeScreen);
    await typeInto(getField(AMOUNT_FIELD), '20');
    await waitFor(() => expect(rateReads()).toHaveLength(1), WAIT);

    expect(screenText()).toContain('Pagarás 20.60 USD');
    showsNoCredit();

    answer(json(rateRow(695)));
    await waitFor(() => expect(screenText()).toContain(estimate('13,900 CUP')), WAIT);
  });

  it('a failed request shows no CUP (no default rate)', async () => {
    backend.onPath('/rest/v1/exchange_rates', () => json({ message: 'upstream timeout' }, { status: 500 }));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(rateReads()).toHaveLength(1), WAIT);
    await typeInto(getField(AMOUNT_FIELD), '20');

    expect(screenText()).toContain('Pagarás 20.60 USD');
    showsNoCredit();
  });

  it('no current rate shows no CUP', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, []));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(rateReads()).toHaveLength(1), WAIT);
    await typeInto(getField(AMOUNT_FIELD), '50');

    showsNoCredit();
  });

  it('a rate older than the window (24 h by default) shows no CUP', async () => {
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695, hoursAgo(25))]));
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(rateReads()).toHaveLength(1), WAIT);
    await typeInto(getField(AMOUNT_FIELD), '50');

    showsNoCredit();
  });
});

// TG-120 (cross-review R1-01): the payment functions refuse a card paid from Cuba, with a detail in
// English, and a toast shows one line. The rider's top-up already warned before paying (TG-102).
describe('driver recharge: from Cuba', () => {
  const NOTICE = 'El pago con tarjeta solo funciona desde fuera de Cuba. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.';
  const SUPPORT = 'Si estás en Cuba, escribe a soporte para recargar tu saldo de trabajo.';
  /** The switch of tricigo.com/recargar, as the server answers it. */
  const relativesPage = (answer: (req: FakeRequest) => ReturnType<typeof json> | Promise<ReturnType<typeof json>>) =>
    backend.onPath('/rest/v1/feature_flags', (req) => (req.path.includes('diaspora_recharge_enabled') ? answer(req) : emptyRestResponse(req)));
  const reads = () => backend.requests.filter((r) => r.path.includes('diaspora_recharge_enabled')).length;

  beforeEach(() => {
    relativesPage((req) => restRowsResponse(req, [{ value: true }]));
    backend.onPath('/rest/v1/exchange_rates', (req) => restRowsResponse(req, [rateRow(695)]));
    // create-netopia-payment-intent for a card paid from Cuba, as it answers.
    backend.onFunction('create-netopia-payment-intent', () => json({
      ok: false,
      error: 'region_unsupported',
      detail: 'Card payments are not available from this region. Ask a contact abroad to top-up the wallet on your behalf.',
    }, { status: 451 }));
  });

  /** Support is the way out, in the notice, in its link and in the dialog of the refusal. */
  async function sendsToSupport() {
    vi.mocked(Alert.alert).mockClear();
    const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    openURL.mockClear();
    const push = vi.spyOn(router, 'push').mockImplementation(() => {});
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    expect(screenText()).toContain(SUPPORT);
    expect(screenText()).not.toContain('tricigo.com/recargar');
    const support = Array.from(document.querySelectorAll<HTMLElement>('[role="link"]')).find((el) => el.textContent === 'Escribir a soporte');
    await press(support!);
    expect(push).toHaveBeenCalledWith('/profile/help');
    expect(openURL).not.toHaveBeenCalled();
    await typeInto(getField(AMOUNT_FIELD), '20');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(
      'El pago no se completó', 'No se puede pagar con tarjeta desde tu país. Escribe a soporte para recargar tu saldo de trabajo.',
    ), WAIT);
  }

  it('says before paying who can pay, and explains the refusal in a dialog', async () => {
    vi.mocked(Alert.alert).mockClear();
    const toast = vi.spyOn(Toast, 'show').mockImplementation(() => {});
    const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(true);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain('≈ 13,900 CUP'), WAIT);
    await waitFor(() => expect(screenText()).toContain(NOTICE), WAIT);
    expect(screenText().indexOf(NOTICE)).toBeLessThan(screenText().lastIndexOf('Pagar con tarjeta'));
    const relatives = Array.from(document.querySelectorAll<HTMLElement>('[role="link"]'))
      .find((el) => el.textContent === 'Abrir la página para familiares');
    await press(relatives!);
    expect(openURL).toHaveBeenCalledWith('https://tricigo.com/recargar');

    await typeInto(getField(AMOUNT_FIELD), '20');
    await press(getButton('Pagar con tarjeta'));
    await waitFor(() => expect(Alert.alert).toHaveBeenCalledWith(
      'El pago no se completó',
      'No se puede pagar con tarjeta desde tu país. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.',
    ), WAIT);
    expect(backend.calls('create-netopia-payment-intent')).toHaveLength(1);
    expect(toast).not.toHaveBeenCalled();
  });

  // Cross-review c6, R1-01: the payment of a relative goes to the wallet of the account's role. An
  // admin with an approved driver profile keeps that role, and the money would land as a passenger.
  it.each(['admin', 'super_admin', undefined] as const)('an account with the role %s is sent to support, before and after the refusal', async (role) => {
    useAuthStore.getState().setUser({ ...DRIVER, role } as never);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(reads()).toBe(1), WAIT);
    await sendsToSupport();
  });

  // Cross-review c7, R1-01: that page only takes a Cuban mobile, and puts +53 before what is typed. It
  // looked for +5312025550123 when the driver's number is +12025550123.
  it.each(['+12025550123', '+34600000000', '', null, undefined] as const)('with the number %s, which that page cannot find, support', async (phone) => {
    useAuthStore.getState().setUser({ ...DRIVER, phone } as never);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(reads()).toBe(1), WAIT);
    await sendsToSupport();
  });

  it('a mobile of the new prefixes (+536) can be paid by a relative', async () => {
    useAuthStore.getState().setUser({ ...DRIVER, phone: '+5363000002' } as never);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain(NOTICE), WAIT);
  });

  // Cross-review c7, R1-02: the page can be switched off, and then it shows no form.
  it.each([
    ['is off', (req: FakeRequest) => restRowsResponse(req, [{ value: false }])],
    ['cannot be read', () => json({ message: 'timeout' }, { status: 500 })],
    ['has no row', (req: FakeRequest) => emptyRestResponse(req)],
    ['is still being read', () => new Promise<ReturnType<typeof json>>(() => {})],
  ] as const)('support when the switch of that page %s', async (_name, answer) => {
    relativesPage(answer);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(reads()).toBe(1), WAIT);
    await sendsToSupport();
  });

  // Cross-review c7, round 2: the screen stays open while the app is in the background.
  it.each([
    ['is off by then', (req: FakeRequest) => restRowsResponse(req, [{ value: false }])],
    ['cannot be read again', () => json({ message: 'timeout' }, { status: 500 })],
    ['is still being read again', () => new Promise<ReturnType<typeof json>>(() => {})],
  ] as const)('back from the background, support when the switch %s', async (_name, answer) => {
    const back: ((state: string) => void)[] = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      back.push(fn);
      return { remove: () => {} };
    }) as never);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain(NOTICE), WAIT);
    relativesPage(answer);
    await act(async () => { back.forEach((fn) => fn('active')); });
    await waitFor(() => expect(reads()).toBe(2), WAIT);
    await sendsToSupport();
  });

  it('back from the background with the page still on, a relative can pay', async () => {
    const back: ((state: string) => void)[] = [];
    vi.spyOn(AppState, 'addEventListener').mockImplementation(((_event: string, fn: (state: string) => void) => {
      back.push(fn);
      return { remove: () => {} };
    }) as never);
    await renderScreen(RechargeScreen);
    await waitFor(() => expect(screenText()).toContain(NOTICE), WAIT);
    await act(async () => { back.forEach((fn) => fn('active')); });
    await waitFor(() => expect(reads()).toBe(2), WAIT);
    await waitFor(() => expect(screenText()).toContain(NOTICE), WAIT);
  });

  it('any other failure still says so in a toast', async () => {
    vi.mocked(Alert.alert).mockClear();
    const toast = vi.spyOn(Toast, 'show').mockImplementation(() => {});
    backend.onFunction('create-netopia-payment-intent', () => json({ ok: false, error: 'internal' }, { status: 500 }));
    await renderScreen(RechargeScreen);
    await typeInto(getField(AMOUNT_FIELD), '20');
    await press(getButton('Pagar con tarjeta'));

    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.objectContaining({ type: 'error' })), WAIT);
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
