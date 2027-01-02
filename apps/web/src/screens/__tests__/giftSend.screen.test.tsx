// Sending a gift on the web (/wallet/gift): whose it is, how much, and one gift per tap (TG-18).
import type { ReactNode } from 'react';
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanupScreens, flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const RIDER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
const LUIS = { id: '77777777-7777-4777-8777-777777777777', full_name: 'Luis A.' };
const ANA = { id: '88888888-8888-4888-8888-888888888888', full_name: 'Ana B.' };
const MY_CODE = 'TRIC1234';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/wallet/gift',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
const account = { user: RIDER };
vi.mock('@/app/providers', () => ({ useAuth: () => ({ user: account.user, isAuthenticated: true, isLoading: false, signOut: async () => undefined }) }));

import GiftPage from '@/app/wallet/gift/page';

const web = (key: string, options = {}) => tr(key, { ns: 'web', ...options });
let backend: FakeSupabase;
let send: () => Response | Promise<Response>;
let myCode: () => Response;
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

beforeEach(async () => {
  account.user = RIDER;
  sessionStorage.clear();
  send = () => json('99999999-9999-4999-8999-999999999999');
  backend = installFakeSupabase();
  myCode = () => json(MY_CODE);
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 1500, held_balance: 0, balance_usd_cents: null, held_balance_usd_cents: null, migration_rate: null }]));
  backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => myCode());
  backend.onPath('/rest/v1/rpc/find_user_by_gift_code', (req) => json([(req.body as { p_code: string }).p_code === 'ANAB1234' ? ANA : LUIS]));
  backend.onPath('/rest/v1/rpc/send_gift', () => send());
  await backend.signIn(RIDER);
});
afterEach(() => { if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else Reflect.deleteProperty(navigator, 'clipboard'); });

const CODE_FIELD = () => tr('gift.code_placeholder');
const sends = () => backend.requests.filter((r) => r.path.includes('/rpc/send_gift'));
const field = (id: string) => document.getElementById(id) as HTMLInputElement;
const alertText = () => document.querySelector('[role="alert"]')?.textContent ?? null;

async function find(code: string) {
  await waitFor(() => getField(CODE_FIELD()));
  await typeInto(getField(CODE_FIELD()), code);
  await press(getButton(tr('gift.search')));
}

describe('web gift', () => {
  it('says on the button how much goes and to whom, and sends one gift for two taps', async () => {
    let answer!: (r: Response) => void;
    send = () => new Promise((resolve) => { answer = resolve; });
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), '500');
    const button = getButton(web('gift.send_to', { amount: '500 TriciCoin', name: 'Luis A.' }));
    await act(async () => { button.click(); button.click(); });
    await flush();
    expect(sends()).toHaveLength(1);
    answer(json('99999999-9999-4999-8999-999999999999'));
    await waitFor(() => expect(document.activeElement?.textContent).toBe(tr('gift.success_msg', { amount: '500 TriciCoin', name: 'Luis A.' })));
    expect(document.querySelector('[role="status"]')?.textContent).toBe(tr('gift.success_msg', { amount: '500 TriciCoin', name: 'Luis A.' }));
  });

  it('says next to the button that it did not go, and sends the same gift again', async () => {
    send = () => { throw new TypeError('Failed to fetch'); };
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), '500');
    const label = web('gift.send_to', { amount: '500 TriciCoin', name: 'Luis A.' });
    await press(getButton(label));
    await waitFor(() => expect(alertText()).toBeTruthy());
    expect(field('gift-amount').value).toBe('500');
    send = () => json('99999999-9999-4999-8999-999999999999');
    await press(getButton(label));
    await waitFor(() => expect(screenText()).toContain(web('gift.sent_once', { amount: '500 TriciCoin', name: 'Luis A.' })));
    // The same key: a first try that did reach the server is not charged twice.
    const keys = sends().map((r) => (r.body as { p_idempotency_key: string }).p_idempotency_key);
    expect(keys.at(-1)).toBeTruthy();
    expect(new Set(keys).size).toBe(1);
  });

  describe('an answer that was lost', () => {
    const label = () => web('gift.send_to', { amount: '500 TriciCoin', name: 'Luis A.' });
    const keys = () => sends().map((r) => (r.body as { p_idempotency_key: string }).p_idempotency_key);
    const write = async (code: string, amount: string) => {
      await find(code);
      await waitFor(() => expect(field('gift-amount')).not.toBeNull());
      await typeInto(field('gift-amount'), amount);
    };
    const loseOne = async () => {
      send = () => { throw new TypeError('Failed to fetch'); };
      await renderScreen(GiftPage);
      await write('LUIS1234', '500');
      await press(getButton(label()));
      await waitFor(() => expect(alertText()).toBe(web('gift.send_unknown')));
      send = () => json('99999999-9999-4999-8999-999999999999');
    };
    const sentAgain = async () => {
      await press(getButton(label()));
      await waitFor(() => expect(screenText()).toContain(web('gift.sent_once', { amount: '500 TriciCoin', name: 'Luis A.' })));
    };
    afterEach(() => { vi.restoreAllMocks(); });

    it('the same gift after «Cambiar» keeps its key: the server does not charge it twice', async () => {
      await loseOne();
      await press(getButton(tr('gift.change')));
      await write('LUIS1234', '500');
      await sentAgain();
      expect(new Set(keys()).size).toBe(1);
    });

    it('and after reloading the page', async () => {
      await loseOne();
      await cleanupScreens();
      await renderScreen(GiftPage);
      await write('LUIS1234', '500');
      await sentAgain();
      expect(new Set(keys()).size).toBe(1);
    });

    it('is the same gift for as long as the page says so, whatever the time and the message', async () => {
      await loseOne();
      const real = Date.now.bind(Date);
      vi.spyOn(Date, 'now').mockImplementation(() => real() + 3 * 60 * 60_000);
      expect(alertText()).toBe(web('gift.send_unknown'));
      await typeInto(field('gift-note'), 'Feliz Navidad');
      await sentAgain();
      expect(new Set(keys()).size).toBe(1);
    });

    it('also in a browser that keeps nothing', async () => {
      const storage = Object.getOwnPropertyDescriptor(window, 'sessionStorage')!;
      Object.defineProperty(window, 'sessionStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
      try {
        await loseOne();
        await sentAgain();
        expect(new Set(keys()).size).toBe(1);
      } finally {
        Object.defineProperty(window, 'sessionStorage', storage);
      }
    });

    it('a refusal of the second try never says that nothing was charged, and a third one keeps the key', async () => {
      await loseOne();
      send = () => json({ code: 'P0001', message: 'Forbidden: can only gift from your own wallet', details: null, hint: null }, { status: 400 });
      await press(getButton(label()));
      await waitFor(() => expect(alertText()).toBe(web('gift.refused_again')));
      send = () => json('99999999-9999-4999-8999-999999999999');
      await sentAgain();
      expect(new Set(keys()).size).toBe(1);
    });

    it('a first try that the server refused is over: the next one is another gift', async () => {
      send = () => json({ code: 'P0001', message: 'Your wallet is frozen', details: null, hint: null }, { status: 400 });
      await renderScreen(GiftPage);
      await write('LUIS1234', '500');
      await press(getButton(label()));
      await waitFor(() => expect(alertText()).toBe(web('gift.refused_frozen')));
      send = () => json('99999999-9999-4999-8999-999999999999');
      await press(getButton(label()));
      await waitFor(() => expect(screenText()).toContain(tr('gift.success_msg', { amount: '500 TriciCoin', name: 'Luis A.' })));
      expect(new Set(keys()).size).toBe(2);
    });

    it('another amount is another gift, and so is the same one once it went out', async () => {
      await loseOne();
      const lost = keys()[0];
      await typeInto(field('gift-amount'), '600');
      await press(getButton(web('gift.send_to', { amount: '600 TriciCoin', name: 'Luis A.' })));
      await waitFor(() => expect(screenText()).toContain('600 TriciCoin'));
      expect(keys().at(-1)).not.toBe(lost);
      const second = keys().at(-1);
      await write('LUIS1234', '600');
      await press(getButton(web('gift.send_to', { amount: '600 TriciCoin', name: 'Luis A.' })));
      await waitFor(() => expect(keys().at(-1)).not.toBe(second));
    });
  });

  it.each([
    ['Insufficient balance. Available: 10, Required: 500', undefined, () => web('gift.refused_balance')],
    ['Your wallet is frozen', undefined, () => web('gift.refused_frozen')],
    ['Recipient not found or inactive', undefined, () => web('gift.refused_recipient')],
    ['Enviaste demasiados regalos hoy. Intenta de nuevo más tarde.', 'gift_rate_limited', () => web('gift.refused_limit')],
    ['Forbidden: can only gift from your own wallet', undefined, () => web('gift.send_failed')],
  ])('says in the language of the page why the server refused: %s', async (message, details, said) => {
    send = () => json({ code: 'P0001', message, details: details ?? null, hint: null }, { status: 400 });
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), '500');
    await press(getButton(web('gift.send_to', { amount: '500 TriciCoin', name: 'Luis A.' })));
    await waitFor(() => expect(alertText()).toBe(said()));
  });

  it('with more balance than the most a gift can be, says that limit and not the balance', async () => {
    backend.onPath('/rest/v1/wallet_accounts', (req) => restRowsResponse(req, [{ balance: 250_000, held_balance: 0 }]));
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), '150000');
    expect(screenText()).toContain(web('gift.amount_over_max', { max: '100,000 TriciCoin' }));
    expect(isDisabled(getButton(tr('gift.send')))).toBe(true);
  });

  it.each([
    ['0', () => web('gift.amount_min')],
    ['2000', () => web('gift.amount_over', { balance: '1,500 TriciCoin' })],
  ])('says at the field what is wrong with %s', async (amount, message) => {
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), amount);
    const input = field('gift-amount');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const said = input.getAttribute('aria-describedby')!.split(' ').map((id) => document.getElementById(id)?.textContent);
    expect(said).toContain(message());
    expect(isDisabled(getButton(tr('gift.send')))).toBe(true);
  });

  it('starts again for another account: the first one’s gift is neither shown nor sent by the second', async () => {
    send = () => { throw new TypeError('Failed to fetch'); };
    let draw!: (n: number) => void;
    await renderScreen(function Host() { draw = useState(0)[1]; return <GiftPage />; });
    await find('LUIS1234');
    await waitFor(() => expect(field('gift-amount')).not.toBeNull());
    await typeInto(field('gift-amount'), '500');
    await press(getButton(web('gift.send_to', { amount: '500 TriciCoin', name: 'Luis A.' })));
    await waitFor(() => expect(alertText()).toBeTruthy());
    account.user = { id: '22222222-2222-4222-8222-222222222222', phone: '+5350000002' };
    await act(async () => { draw(1); });
    await waitFor(() => getField(CODE_FIELD()));
    expect(screenText()).not.toContain('Luis A.');
    expect(field('gift-amount')?.value ?? '').toBe('');
  });

  it('never puts the answer of an earlier search as the recipient', async () => {
    let late!: (r: Response) => void;
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', (req) => ((req.body as { p_code: string }).p_code === 'ANAB1234' ? json([ANA]) : new Promise((resolve) => { late = resolve; })));
    await renderScreen(GiftPage);
    await find('LUIS1234');
    await typeInto(getField(CODE_FIELD()), 'ANAB1234');
    await press(getButton(tr('gift.search')));
    await waitFor(() => expect(screenText()).toContain('Ana B.'));
    late(json([LUIS]));
    await flush();
    expect(screenText()).toContain('Ana B.');
    expect(screenText()).not.toContain('Luis A.');
  });

  it('says at the field that nobody has that code', async () => {
    backend.onPath('/rest/v1/rpc/find_user_by_gift_code', () => json([]));
    await renderScreen(GiftPage);
    await find('NADIE123');
    await waitFor(() => expect(alertText()).toBe(tr('gift.recipient_not_found')));
    expect(getField(CODE_FIELD()).getAttribute('aria-invalid')).toBe('true');
  });

  it('copies the code once for a double tap, and says what to do when it cannot', async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await renderScreen(GiftPage);
    await waitFor(() => expect(screenText()).toContain(MY_CODE));
    const copy = getButton(tr('copy_code'));
    await act(async () => { copy.click(); });
    await act(async () => { copy.click(); });
    await waitFor(() => expect(screenText()).toContain(web('track.code_copied')));
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(MY_CODE);

    writeText.mockImplementation(() => Promise.reject(new Error('blocked')));
    await press(getButton(tr('gift.share_my_code')));
    await waitFor(() => expect(alertText()).toBe(web('gift.share_failed')));
  });

  it('offers to load my code again when it did not load', async () => {
    myCode = () => json({ message: 'down' }, { status: 503 });
    await renderScreen(GiftPage);
    await waitFor(() => expect(screenText()).toContain(tr('gift.code_load_error')));
    myCode = () => json(MY_CODE);
    await press(queryAllButtons(tr('retry')).at(-1)!);
    await waitFor(() => expect(screenText()).toContain(MY_CODE));
  });
});
