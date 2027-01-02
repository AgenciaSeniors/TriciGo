// ============================================================
// Card payments: the real result, and the limits before paying (TG-133).
//
// - /app/client/wallet and /app/driver/wallet, where NETOPIA sends the payer
//   back, said "el saldo ya está acreditado" to everyone. They now say what
//   get_recharge_result answers, and "en proceso" when it cannot be read.
// - /recargar and /wallet quoted a total for amounts the server refuses.
// ============================================================

import type { ComponentType, ReactNode } from 'react';
import { act, StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, flush, getButton, getByText, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.setConfig({ testTimeout: 30_000 });

const nav = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
  params: new URLSearchParams(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => nav.router,
  useSearchParams: () => nav.params,
  usePathname: () => '/',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
const auth = vi.hoisted(() => ({ state: { user: null as { id: string } | null, isAuthenticated: false, isLoading: false } }));
vi.mock('@/app/providers', () => ({ useAuth: () => auth.state }));

import { i18n } from '@tricigo/i18n/web';
import ClientReturn from '@/app/app/client/wallet/page';
import DriverReturn from '@/app/app/driver/wallet/page';
import CorporatePage from '@/app/profile/corporate/page';
import RechargePage from '@/app/recargar/page';
import WalletPage from '@/app/wallet/page';
import ReceiptsPage from '@/app/wallet/receipts/page';
import GiftPage from '@/app/wallet/gift/page';

const INTENT = 'e0000000-0000-4000-8000-000000000001';
const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', email: null };
const PHONE_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 6a) Mobile';

/** What a page must not say while a decline can still turn into a payment. */
const PAY_AGAIN = /no se cobr|sin cobro|intentarlo de nuevo|intentar de nuevo|otra recarga|no acreditamos/i;

let backend: FakeSupabase;

function openAt(path: string) {
  window.history.replaceState({}, '', path);
  nav.params = new URLSearchParams(window.location.search);
}
function onResult(answer: () => Response) {
  backend.onPath('/rest/v1/rpc/get_recharge_result', answer);
}
/** NETOPIA, through check-netopia-payment, and what the row says from then on. */
function onCheck(answer: string | number, after?: string) {
  backend.onFunction('check-netopia-payment', () => {
    if (after) onResult(() => json(after));
    return typeof answer === 'number' ? json({ error: 'provider_unavailable' }, { status: answer }) : json({ result: answer });
  });
}
const checks = () => backend.calls('check-netopia-payment');
/** The server may close a declined payment at NETOPIA. */
function allowClosing() {
  backend.onPath('/rest/v1/platform_config', (req) => (
    req.path.includes('netopia_close_enabled') ? restRowsResponse(req, [{ value: true }]) : emptyRestResponse(req)));
}
const supportLink = () => [...document.querySelectorAll('a')].find((a) => a.textContent === 'Escribir a soporte');

beforeEach(() => {
  auth.state = { user: null, isAuthenticated: false, isLoading: false };
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/exchange_rates', (req) =>
    restRowsResponse(req, [{ usd_cup_rate: 600, fetched_at: new Date().toISOString() }]));
  openAt('/');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe.each([
  ['client', ClientReturn, 'tricigo', 'Abrir en TriciGo'],
  ['driver', DriverReturn, 'tricigo-driver', 'Abrir en TriciGo Conductor'],
] as const)('/app/%s/wallet on a phone without a session', (app, Page, scheme, openLabel) => {
  beforeEach(() => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    openAt(`/app/${app}/wallet?intent=${INTENT}`);
  });

  it.each([
    ['credited', 'Saldo acreditado', /el saldo ya está en tu cuenta/],
    ['confirming', 'Estamos confirmando el pago con el banco', /No pagues otra vez hasta ver el resultado/],
    ['declined', 'El banco no aprobó el pago', /Puedes intentarlo de nuevo desde la app/],
    // A notice that failed it, and NETOPIA then said 4: the payer canceled, the bank declined nothing.
    ['canceled', 'El pago se canceló', /No se cobró nada\. Puedes intentarlo de nuevo desde la app/],
    ['closed', 'Ese pago se cerró sin cobro', /Puedes hacer otra recarga desde la app/],
    ['unconfirmed', 'No llegó la confirmación del pago', /Si tu banco muestra el cargo/],
    ['refunded', 'El pago se devolvió', /Devolvimos esta recarga/],
    ['processing', 'Tu pago está en proceso', /no pagues otra vez/],
  ])('%s', async (result, title, body) => {
    onResult(() => json(result));
    await renderScreen(Page);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(title));
    expect(screenText()).toMatch(body);
    if (result !== 'credited') expect(screenText()).not.toMatch(/acreditad/i);
    // Support, with the reference of the payment, while there is no result.
    expect(!!supportLink()).toBe(['confirming', 'unconfirmed', 'processing'].includes(result));
    expect(backend.requests.find((r) => r.path.includes('get_recharge_result'))?.body).toEqual({ p_intent_id: INTENT });
    const open = [...document.querySelectorAll('a')].find((a) => a.textContent === openLabel);
    expect(open?.getAttribute('href')).toBe(`${scheme}://wallet?intent=${INTENT}`);
  });

  it.each([
    ['the function does not exist', () => json({ code: 'PGRST202', message: 'x' }, { status: 404 })],
    ['the id is unknown', () => json(null)],
    ['there is no connection', () => { throw new TypeError('Failed to fetch'); }],
  ])('says in process when %s', async (_why, answer) => {
    onResult(answer);
    await renderScreen(Page);
    await waitFor(() => expect(backend.requests.some((r) => r.path.includes('get_recharge_result'))).toBe(true));
    expect(document.querySelector('h1')?.textContent).toBe('Tu pago está en proceso');
    expect(screenText()).not.toMatch(/acreditad/i);
  });

  it('without an intent it claims nothing and asks nothing', async () => {
    openAt(`/app/${app}/wallet`);
    await renderScreen(Page);
    expect(document.querySelector('h1')?.textContent).toBe('Abre la app para ver tus recargas');
    expect(backend.requests.some((r) => r.path.includes('get_recharge_result'))).toBe(false);
  });
});

describe('the result changes while the page is open', () => {
  it('a declined notice followed by the paid one ends as credited, and then it stops asking', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    openAt(`/app/client/wallet?intent=${INTENT}`);
    const answers = ['processing', 'confirming', 'credited'];
    onResult(() => json(answers.shift() ?? 'credited'));
    await renderScreen(ClientReturn);
    await advance(0);
    expect(screenText()).toContain('Tu pago está en proceso');
    await advance(3000);
    expect(screenText()).toContain('Estamos confirmando el pago con el banco');
    expect(screenText()).not.toMatch(PAY_AGAIN);
    await advance(3000);
    expect(screenText()).toContain('Saldo acreditado');
    const reads = () => backend.requests.filter((q) => q.path.includes('get_recharge_result')).length;
    const asked = reads();
    await advance(30_000);
    expect(reads()).toBe(asked);
  });

  it('a decline never becomes a result with time, only when the server says so, and a late payment still shows', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    openAt(`/app/client/wallet?intent=${INTENT}`);
    onResult(() => json('confirming'));
    await renderScreen(ClientReturn);
    for (let i = 0; i < 19; i++) await advance(60_000);
    expect(screenText()).toContain('Estamos confirmando el pago con el banco');
    expect(screenText()).not.toMatch(PAY_AGAIN);
    onResult(() => json('declined'));
    await advance(15_000);
    expect(screenText()).toContain('El banco no aprobó el pago');
    onResult(() => json('credited'));
    await advance(15_000);
    expect(screenText()).toContain('Saldo acreditado');
  });

  it('stops after twenty minutes and asks again when the tab comes back', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    openAt(`/app/client/wallet?intent=${INTENT}`);
    onResult(() => json('processing'));
    await renderScreen(ClientReturn);
    for (let i = 0; i < 25; i++) await advance(60_000);
    expect(backend.requests.filter((q) => q.path.includes('get_recharge_result'))).toHaveLength(112);
    onResult(() => json('credited'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(0);
    expect(screenText()).toContain('Saldo acreditado');
  });

  it('a check after the reads ran out starts them again, so a credit that takes a while still shows', async () => {
    vi.useFakeTimers();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(PHONE_UA);
    openAt(`/app/client/wallet?intent=${INTENT}`);
    onResult(() => json('processing'));
    await renderScreen(ClientReturn);
    for (let i = 0; i < 25; i++) await advance(60_000);
    const reads = () => backend.requests.filter((q) => q.path.includes('get_recharge_result')).length;
    expect(reads()).toBe(112);
    // NETOPIA says it was paid: the webhook credits in the background, the row is still in process.
    onCheck('processing');
    await press(getButton('Salí sin pagar'));
    await advance(0);
    expect(checks()).toHaveLength(1);
    onResult(() => json('credited'));
    await advance(3000);
    expect(screenText()).toContain('Saldo acreditado');
  });
});

describe('asking NETOPIA before paying again', () => {
  const back = `/recargar?status=processing&intent=${INTENT}`;
  const form = () => document.getElementById('rec-amount');
  async function openResult(result: string, text: string) {
    onResult(() => json(result));
    openAt(back);
    await renderScreen(RechargePage);
    await waitFor(() => expect(screenText()).toContain(text));
  }

  it('a decline, while we may not close payments: only support, with the reference', async () => {
    await openResult('confirming', 'Estamos confirmando el pago con el banco.');
    await waitFor(() => expect(supportLink()).toBeTruthy());
    expect(queryAllButtons('Quiero intentar de nuevo')).toHaveLength(0);
    expect(form()).toBeNull();
    expect(screenText()).toContain('Referencia del pago: E0000000.');
    expect(supportLink()!.getAttribute('href')).not.toContain(INTENT);
    expect(checks()).toHaveLength(0);
  });

  it('a decline NETOPIA closes: the form appears', async () => {
    allowClosing();
    onCheck('declined', 'declined');
    await openResult('confirming', 'Estamos confirmando el pago con el banco.');
    await press(await waitFor(() => getButton('Quiero intentar de nuevo')));
    await waitFor(() => expect(form()).not.toBeNull());
    expect(screenText()).toContain('se cerró sin cobro. Puedes intentarlo de nuevo.');
    expect(checks().map((c) => c.body)).toEqual([{ intent_id: INTENT }]);
  });

  it.each([
    ['still open', 'confirming', 'El pago todavía no se cerró'],
    ['NETOPIA does not answer', 503, 'No pudimos consultar el pago ahora.'],
    ['asked too often', 429, 'No pudimos consultar el pago ahora.'],
    ['a payment the server does not know (Stripe)', 'unknown', 'Este pago no se puede consultar desde aquí.'],
  ])('a decline, %s: no form, and it says which of the two', async (_why, answer, text) => {
    allowClosing();
    onCheck(answer);
    await openResult('confirming', 'Estamos confirmando el pago con el banco.');
    const button = await waitFor(() => getButton('Quiero intentar de nuevo'));
    await press(button);
    await waitFor(() => expect(screenText()).toContain(text));
    // NETOPIA was not asked about a payment it does not have: it cannot be said to be open.
    if (answer === 'unknown') expect(screenText()).not.toContain('El pago todavía no se cerró');
    expect(form()).toBeNull();
    // The button itself aside, nothing says that it is fine to pay again.
    expect(screenText().replace('Quiero intentar de nuevo', '')).not.toMatch(PAY_AGAIN);
    // The server takes one question every 20 seconds.
    expect(isDisabled(getButton('Quiero intentar de nuevo'))).toBe(true);
  });

  it('it was charged after all: credited, without the form', async () => {
    allowClosing();
    onCheck('credited', 'credited');
    await openResult('confirming', 'Estamos confirmando el pago con el banco.');
    await press(await waitFor(() => getButton('Quiero intentar de nuevo')));
    await waitFor(() => expect(screenText()).toContain('La recarga se acreditó.'));
    expect(form()).toBeNull();
  });

  describe.each([['processing', 'Pago en proceso.'], ['unconfirmed', 'No llegó la confirmación del pago.']])('left without paying (%s)', (result, text) => {
    it('has no form, and neither has it while the payment is open', async () => {
      onCheck(result);
      await openResult(result, text);
      expect(form()).toBeNull();
      await press(getButton('Salí sin pagar'));
      await waitFor(() => expect(screenText()).toContain('El pago todavía no se cerró'));
      expect(form()).toBeNull();
    });

    it('has it when NETOPIA says the payment ended', async () => {
      onCheck('closed', 'closed');
      await openResult(result, text);
      await press(getButton('Salí sin pagar'));
      await waitFor(() => expect(form()).not.toBeNull());
      expect(screenText()).toContain('Ese pago se cerró sin cobro.');
    });
  });

  it('not processed, when the server accepts it: the form, and not to pay on the old page too', async () => {
    onCheck('not_started');
    await openResult('processing', 'Pago en proceso.');
    await press(getButton('Salí sin pagar'));
    await waitFor(() => expect(form()).not.toBeNull());
    expect(screenText()).toContain('no pagues también en la página anterior');
    // A decline that arrives now takes it away.
    onResult(() => json('confirming'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(form()).toBeNull());
  });

  it('a read from before the answer does not take the form away', async () => {
    allowClosing();
    onCheck('declined');
    await openResult('confirming', 'Estamos confirmando el pago con el banco.');
    const button = await waitFor(() => getButton('Quiero intentar de nuevo'));
    const held: (() => void)[] = [];
    backend.onPath('/rest/v1/rpc/get_recharge_result', () =>
      new Promise<Response>((resolve) => { held.push(() => resolve(json('confirming'))); }));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(held.length).toBeGreaterThan(0));
    await press(button);
    await waitFor(() => expect(form()).not.toBeNull());
    await act(async () => { held.shift()!(); await new Promise((done) => setTimeout(done, 30)); });
    expect(form()).not.toBeNull();
  });
});

describe('/recargar', () => {
  // TG-489: elTOQUE's terms ask to be named as the source of its rate.
  it.each([['eltoque_api', true], ['manual', false]])('a rate from %s names elTOQUE: %s', async (source, named) => {
    openAt('/recargar');
    backend.onPath('/rest/v1/exchange_rates', (req) =>
      restRowsResponse(req, [{ usd_cup_rate: 600, fetched_at: new Date().toISOString(), source }]));
    await renderScreen(RechargePage);
    await waitFor(() => expect(screenText()).toContain('600 CUP / USD'));
    if (named) expect(getByText('Tasa informal de elTOQUE').previousElementSibling!.textContent).toContain('600 CUP / USD');
    else expect(screenText()).not.toContain('elTOQUE');
  });

  // React runs the effect twice in development: the first read can answer last, and fail.
  it('an older read that fails does not take the source away from the rate that is shown', async () => {
    openAt('/recargar');
    const answers: Array<(response: Response) => void> = [];
    let request: Parameters<typeof restRowsResponse>[0];
    backend.onPath('/rest/v1/exchange_rates', (req) => { request = req; return new Promise<Response>((resolve) => answers.push(resolve)); });
    // At the root: React repeats the effects only there.
    await renderScreen(StrictMode as unknown as ComponentType<{ children: ReactNode }>, { children: <RechargePage /> });
    await waitFor(() => expect(answers.length).toBeGreaterThan(1));
    await act(async () => { answers.at(-1)!(await restRowsResponse(request, [{ usd_cup_rate: 600, fetched_at: new Date().toISOString(), source: 'eltoque_api' }])); });
    await waitFor(() => expect(screenText()).toContain('600 CUP / USD'));
    await act(async () => { answers.slice(0, -1).forEach((answer) => answer(json({ message: 'bad request' }, { status: 400 }))); });
    await flush();
    expect(screenText()).toContain('600 CUP / USD');
    getByText('Tasa informal de elTOQUE');
  });

  const phone = () => getField('Teléfono del usuario a recargar');
  const amount = () => getField('Monto a recargar (USD)');
  async function open() {
    await renderScreen(RechargePage);
    await waitFor(() => getButton('Realizar pago'));
  }
  async function typeAndLeave(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
    await act(async () => { field.focus(); });
    await typeInto(field, value);
    await act(async () => { field.blur(); });
  }

  it('says who it is for, the limits, the fee and who takes the payment before typing', async () => {
    await open();
    expect(screenText()).toContain('Para familiares fuera de Cuba');
    expect(screenText()).toContain('Desde Cuba no se puede pagar con tarjeta. Si estás en Cuba, comparte esta página con un familiar');
    expect(screenText()).toContain('De 20 a 500 USD. La comisión es del 3 % (mínimo 0.50 USD) y se suma al pago.');
    expect(screenText()).toMatch(/NETOPIA Payments, con tarjeta de crédito o débito Visa o Mastercard/);
    expect(amount().placeholder).toBe('Ej.: 50');
  });

  it.each([
    ['1000000', 'El monto máximo es 500 USD por recarga.'],
    ['5', 'El monto mínimo es 20 USD.'],
    ['25.5.5', 'Escribe un monto válido, por ejemplo 50 o 25.50.'],
  ])('amount %s: no total, and the reason on leaving the field', async (value, reason) => {
    await open();
    await typeAndLeave(amount(), value);
    expect(screenText()).toContain(reason);
    expect(screenText()).toContain('Total a pagar—');
    expect(screenText()).not.toMatch(/\d TriciCoin/);
  });

  it('a short name and half an e-mail say what is wrong', async () => {
    await open();
    await typeAndLeave(getField('Tu nombre'), 'A');
    await typeAndLeave(getField('Tu email (para el comprobante)'), 'correo@');
    expect(screenText()).toContain('Escribe tu nombre, con 2 letras o más.');
    expect(screenText()).toContain('Escribe un email completo');
  });

  it('paying with the form empty says what is missing and sends nothing', async () => {
    await open();
    await press(getButton('Realizar pago'));
    expect(screenText()).toContain('Escribe los 8 dígitos del número en Cuba.');
    expect(screenText()).toContain('Escribe el monto a recargar.');
    expect(document.activeElement).toBe(phone());
    expect(backend.calls('create-netopia-recharge-intent')).toHaveLength(0);
  });

  it('a valid form quotes the total and sends that amount', async () => {
    backend.onFunction('resolve-recharge-recipient', () => json({ found: true, fullName: 'María P.' }));
    backend.onFunction('create-netopia-recharge-intent', () => json({ ok: false, error: 'amount_too_high', max_usd: 500 }, { status: 400 }));
    await open();
    await typeAndLeave(phone(), '55550100');
    await waitFor(() => expect(screenText()).toContain('Recargando a: María P.'));
    await typeAndLeave(amount(), '25,50');
    expect(screenText()).toContain('Total a pagar$26.27');
    await typeAndLeave(getField('Tu nombre'), 'Ana');
    await typeAndLeave(getField('Tu email (para el comprobante)'), 'ana@example.com');
    await typeAndLeave(getField('Tu teléfono'), '+34 600 000 001');
    await selectOption(document.querySelector<HTMLSelectElement>('#rec-country')!, 'ES');
    await press(getButton('Realizar pago'));
    await waitFor(() => expect(backend.calls('create-netopia-recharge-intent')).toHaveLength(1));
    expect(backend.calls('create-netopia-recharge-intent')[0]!.body).toMatchObject({ amount_usd: 25.5 });
    // The server's refusal of an amount has its own text, not the generic one.
    await waitFor(() => expect(screenText()).toContain('El monto máximo es 500 USD por recarga.'));
  });

  // TG-470: the two functions charge nothing when the wallet it goes to could not be read, and say it in Spanish.
  it.each([
    ['es', 'No pudimos comprobar la billetera de esa persona, así que no se cobró nada. Vuelve a intentarlo en unos minutos.'],
    ['en', "We couldn't check that person's wallet, so nothing was charged. Try again in a few minutes."],
    ['pt', 'Não conseguimos verificar a carteira dessa pessoa, então nada foi cobrado. Tente de novo em alguns minutos.'],
  ])('in %s, a wallet that could not be checked', async (language, text) => {
    backend.onFunction('resolve-recharge-recipient', () => json({ found: true, fullName: 'María P.' }));
    backend.onFunction('create-netopia-recharge-intent', () => json({ ok: false, error: 'recipient_unavailable',
      detail: 'No pudimos comprobar la billetera de esa persona, así que no se cobró nada. Vuelve a intentarlo en unos minutos.' }, { status: 503 }));
    await open();
    await typeAndLeave(phone(), '55550100');
    await waitFor(() => expect(screenText()).toContain('Recargando a: María P.'));
    await typeAndLeave(amount(), '50');
    await typeAndLeave(getField('Tu nombre'), 'Ana');
    await typeAndLeave(getField('Tu email (para el comprobante)'), 'ana@example.com');
    await typeAndLeave(getField('Tu teléfono'), '+34 600 000 001');
    await selectOption(document.querySelector<HTMLSelectElement>('#rec-country')!, 'ES');
    const pay = getButton('Realizar pago');
    try {
      await act(async () => { await i18n.changeLanguage(language); });
      await press(pay);
      await waitFor(() => expect(screenText()).toContain(text));
    } finally {
      await act(async () => { await i18n.changeLanguage('es'); });
    }
  });

  it('a lookup that fails is not "not a TriciGo user"', async () => {
    backend.onFunction('resolve-recharge-recipient', () => json({ error: 'x' }, { status: 500 }));
    await open();
    await typeAndLeave(phone(), '55550100');
    await waitFor(() => expect(screenText()).toContain('No pudimos comprobar el número.'));
    expect(screenText()).not.toContain('no es usuario de TriciGo');
  });

  it.each([
    ['processing', 'confirming', 'Estamos confirmando el pago con el banco.'],
    ['processing', 'declined', 'El banco no aprobó el pago y se cerró sin cobro.'],
    ['processing', 'closed', 'Ese pago se cerró sin cobro.'],
    ['processing', 'unconfirmed', 'No llegó la confirmación del pago.'],
    ['ok', 'processing', 'Pago en proceso.'],
    ['ok', 'credited', 'La recarga se acreditó.'],
    ['cancel', 'processing', 'Pago cancelado.'],
  ])('back with status=%s and the payment %s', async (status, result, text) => {
    onResult(() => json(result));
    openAt(`/recargar?status=${status}&intent=${INTENT}`);
    await renderScreen(RechargePage);
    await waitFor(() => expect(screenText()).toContain(text));
    if (result !== 'credited') expect(screenText()).not.toContain('La recarga se acreditó.');
    // The form to pay again is there only when the payment ended. "cancel" is Stripe's: the payer did cancel.
    expect(document.getElementById('rec-amount') !== null).toBe(result === 'declined' || result === 'closed' || status === 'cancel');
  });

  it('an expired payment that completes later says it was credited, and another recharge takes a tap', async () => {
    onResult(() => json('unconfirmed'));
    openAt(`/recargar?status=processing&intent=${INTENT}`);
    await renderScreen(RechargePage);
    await waitFor(() => expect(screenText()).toContain('No llegó la confirmación del pago.'));
    onResult(() => json('credited'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('La recarga se acreditó.'));
    expect(document.getElementById('rec-amount')).toBeNull();

    await press(getButton('Hacer otra recarga'));
    await waitFor(() => getButton('Realizar pago'));
    expect(screenText()).not.toContain('La recarga se acreditó.');
  });
});

describe('/wallet', () => {
  // The payment is of the account signed in: the page asks before it says anything of it (TG-454).
  beforeEach(() => {
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: USER.id, status: 'pending' }]));
  });

  it('shows the limits, and no charge for an amount that cannot be paid', async () => {
    await backend.signIn(USER);
    await renderScreen(WalletPage);
    const field = await waitFor(() => getField('Monto de recarga en USD'));
    expect(screenText()).toContain('De 20 a 500 USD.');
    await act(async () => { field.focus(); });
    await typeInto(field, '1000000');
    expect(screenText()).not.toContain('Pagarás');
    await act(async () => { field.blur(); });
    expect(screenText()).toContain('El monto máximo es 500 USD por recarga.');
    await typeInto(field, '100');
    expect(screenText()).toContain('Pagarás $103.00 USD');
    expect(screenText()).not.toContain('El monto máximo');
  });

  it('says before paying that a card is paid from outside Cuba, and the refusal from Cuba reads in Spanish', async () => {
    await backend.signIn(USER);
    // With a wallet, so the page reads the payment provider and "Continuar al pago" can be pressed.
    const account = { id: '22222222-2222-4222-8222-222222222222', user_id: USER.id, account_type: 'customer_cash', balance: 0, held_balance: 0 };
    backend.onPath('/rest/v1/rpc/ensure_wallet_account', () => json(account.id));
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [account]));
    // create-netopia-payment-intent for a card paid from Cuba (cf-ipcountry CU), as it answers.
    backend.onFunction('create-netopia-payment-intent', () => json({
      ok: false,
      error: 'region_unsupported',
      detail: 'Card payments are not available from this region. Ask a contact abroad to top-up the wallet on your behalf.',
    }, { status: 451 }));
    await renderScreen(WalletPage);
    const field = await waitFor(() => getField('Monto de recarga en USD'));
    const notice = 'El pago con tarjeta solo funciona desde fuera de Cuba. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.';
    expect(screenText()).toContain(notice);
    expect(screenText().indexOf(notice)).toBeLessThan(screenText().indexOf('Continuar al pago'));
    const relatives = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Abrir la página para familiares');
    expect(relatives?.getAttribute('href')).toBe('/recargar');

    await typeInto(field, '50');
    await waitFor(() => expect(isDisabled(getButton('Continuar al pago'))).toBe(false));
    await press(getButton('Continuar al pago'));
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toBe(
      'No se puede pagar con tarjeta desde tu país. Si estás en Cuba, un familiar en el exterior puede recargarte en tricigo.com/recargar.'));
    expect(backend.calls('create-netopia-payment-intent')).toHaveLength(1);
    expect(screenText()).not.toMatch(/not available|contact abroad/i);
  });

  it('a payment it cannot read is not in process, failed or received: it could not be checked', async () => {
    await backend.signIn(USER);
    backend.onPath('/rest/v1/payment_intents', () => json({ code: '57014', message: 'Timed out' }, { status: 500 }));
    openAt(`/wallet?intent=${INTENT}`);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('No pudimos comprobar si tienes un pago pendiente.'));
    expect(screenText()).not.toMatch(/Pago en proceso|Pago no completado|Pago recibido|not found|Generando recibo/);
  });

  it('a decline waits, with no way to pay again, and the payment that follows shows as credited', async () => {
    await backend.signIn(USER);
    onResult(() => json('confirming'));
    openAt(`/wallet?intent=${INTENT}`);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Estamos confirmando el pago con el banco'));
    expect(screenText()).not.toMatch(PAY_AGAIN);
    expect(window.location.search).toBe(`?intent=${INTENT}`);
    onResult(() => json('credited'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
    expect(window.location.search).toBe('');
  });

  it.each([['processing', 'Pago en proceso'], ['unconfirmed', 'No llegó la confirmación del pago']])(
    'without a notice (%s): back to the form only when the payment is closed',
    async (result, title) => {
      await backend.signIn(USER);
      onResult(() => json(result));
      onCheck('closed', 'closed');
      openAt(`/wallet?intent=${INTENT}`);
      await renderScreen(WalletPage);
      await waitFor(() => expect(screenText()).toContain(title));
      expect(queryAllButtons(/Volver a la billetera|Intentar de nuevo/)).toHaveLength(0);
      expect(supportLink()).toBeTruthy();
      await press(await waitFor(() => getButton('Salí sin pagar')));
      await waitFor(() => expect(screenText()).toContain('Ese pago se cerró sin cobro.'));
      expect(queryAllButtons('Intentar de nuevo')).toHaveLength(1);
    },
  );

  it('a final decline gives the reason and lets the person try again, and a late payment still shows', async () => {
    await backend.signIn(USER);
    onResult(() => json('declined'));
    backend.onPath('/rest/v1/payment_intents', (req) =>
      restRowsResponse(req, [{ id: INTENT, user_id: USER.id, status: 'failed', error_message: 'Invalid CVV' }]));
    openAt(`/wallet?intent=${INTENT}`);
    await renderScreen(WalletPage);
    await waitFor(() => expect(screenText()).toContain('Pago no completado'));
    expect(screenText()).toContain('Intentar de nuevo');
    await waitFor(() => expect(screenText()).toContain('El código de seguridad (CVV) no es correcto.'));
    onResult(() => json('credited'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('Recarga exitosa'));
    expect(screenText()).not.toContain('Pago no completado');
  });

  it('without a session, the login comes back to the result', async () => {
    openAt(`/wallet?intent=${INTENT}`);
    await renderScreen(WalletPage);
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith(
      `/login?return=/wallet%3Fintent%3D${INTENT}`));
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/payment_intents'))).toBe(false);
  });

  it('"Ir a recargar" of the receipts opens the purchase block', async () => {
    await backend.signIn(USER);
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolled.push(this.id); };
    await renderScreen(ReceiptsPage);
    const link = await waitFor(() => {
      const a = [...document.querySelectorAll('a')].find((el) => el.textContent === 'Ir a recargar');
      expect(a).toBeTruthy();
      return a!;
    });
    openAt(link.getAttribute('href')!);
    await renderScreen(WalletPage);
    await waitFor(() => expect(scrolled).toEqual(['wallet-recharge']));
  });
});

describe('/profile/corporate', () => {
  it('a decline waits for the result too', async () => {
    await backend.signIn(USER);
    // Nothing is said of a payment until the server says that it is of this account.
    backend.onPath('/rest/v1/payment_intents', (req) => restRowsResponse(req, [{ id: INTENT, user_id: USER.id, status: 'pending' }]));
    onResult(() => json('confirming'));
    openAt(`/profile/corporate?intent=${INTENT}`);
    await renderScreen(CorporatePage);
    await waitFor(() => expect(screenText()).toContain('Estamos confirmando el pago con el banco.'));
    expect(screenText()).not.toMatch(PAY_AGAIN);
    expect(supportLink()).toBeTruthy();
    onResult(() => json('declined'));
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(screenText()).toContain('El banco no aprobó el pago'));
    expect(supportLink()).toBeFalsy();
  });
});

describe('/wallet/gift with a code', () => {
  const lookups = () => backend.requests.filter((r) => r.path.includes('find_user_by_gift_code'));

  it('without a session it asks nothing and the login keeps the code', async () => {
    openAt('/wallet/gift?code=ABC123');
    await renderScreen(GiftPage);
    await waitFor(() => expect(nav.router.replace).toHaveBeenCalledWith(
      '/login?return=/wallet/gift%3Fcode%3DABC123'));
    expect(lookups()).toHaveLength(0);
  });

  it('with a session it looks the code up', async () => {
    await backend.signIn(USER);
    auth.state = { user: USER, isAuthenticated: true, isLoading: false };
    openAt('/wallet/gift?code=ABC123');
    await renderScreen(GiftPage);
    await waitFor(() => expect(lookups().length).toBeGreaterThan(0));
  });
});
