import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

// The web login after send-sms-otp answers 429 (00705 caps: 3 codes per number per 10 min,
// 15 per day). It moves to the code step, holds "Reenviar código" for the server's wait,
// cleaned (a day at most, 60 s for a broken value), shows that wait as a clock counted to a
// deadline, and says the exact wait. See docs/superpowers/plans/2026-11-28-web-otp-wait.md.

const { sendOTP } = vi.hoisted(() => ({ sendOTP: vi.fn() }));

vi.mock('@tricigo/api', () => ({
  getSupabaseClient: vi.fn(),
  authService: { sendOTP, verifyOTP: vi.fn(), getUserById: vi.fn() },
  referralService: { applyInviteCode: vi.fn() },
  // Same predicates as packages/api/src/services/auth.service.ts.
  isRateLimitError: (err: unknown) =>
    err instanceof Error &&
    (err as { code?: string }).code === 'rate_limited' &&
    typeof (err as { retryAfterSec?: unknown }).retryAfterSec === 'number',
  isForeignCodesUsedUp: () => false,
  isSmsPausedError: (err: unknown) => err instanceof Error && (err as { code?: string }).code === 'sms_paused',
}));

// t(key, options) without the defaultValue and the namespace, so the assertions see the key and its values.
vi.mock('@tricigo/i18n/web', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) => {
      const { defaultValue: _default, ns: _ns, ...values } = options ?? {};
      return Object.keys(values).length > 0 ? `${key} ${JSON.stringify(values)}` : key;
    },
  }),
}));

const searchParams = new URLSearchParams();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => searchParams,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children),
}));
vi.mock('@/app/providers', () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false }) }));
vi.mock('@/lib/webDevice', () => ({ registerWebLoginDevice: vi.fn() }));

import LoginPage from '@/app/login/page';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHONE = '+5355550199';
const DISPLAY_PHONE = '+53 5555 0199';
const START = new Date('2026-11-28T12:00:00Z');

function rateLimited(retryAfterSec: number): Error {
  return Object.assign(new Error('rate_limited'), { code: 'rate_limited', retryAfterSec });
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ now: START, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  sendOTP.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(React.createElement(LoginPage)));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent?.startsWith(label));
  if (!found) throw new Error(`no button starting with "${label}" in: ${container.textContent}`);
  return found;
}

const resendButton = () => button('auth.resend_code');
const alertText = () => container.querySelector('[role="alert"]')?.textContent ?? null;
/** The line above the code input: "Enviamos un código a …" or the one after a 429. */
const subtitle = () =>
  [...container.querySelectorAll('p')].map((p) => p.textContent ?? '').find((s) => s.startsWith('auth.otp_')) ?? '';

function typePhone(value: string) {
  const input = container.querySelector<HTMLInputElement>('#login-phone')!;
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  act(() => {
    setValue.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function sendCode(result: Error | 'ok', phone = PHONE) {
  if (result === 'ok') sendOTP.mockResolvedValueOnce(undefined);
  else sendOTP.mockRejectedValueOnce(result);
  typePhone(phone);
  await act(async () => {
    button('auth.send_code').click();
  });
}

/** The next send stays out until the test answers it. */
function holdNextSend() {
  let answer!: { resolve: () => void; reject: (err: Error) => void };
  sendOTP.mockImplementationOnce(
    () => new Promise<void>((resolve, reject) => { answer = { resolve: () => resolve(), reject }; }),
  );
  return {
    ok: () => act(async () => { answer.resolve(); }),
    fail: (err: Error) => act(async () => { answer.reject(err); }),
  };
}

async function resend(result: Error | 'ok') {
  if (result === 'ok') sendOTP.mockResolvedValueOnce(undefined);
  else sendOTP.mockRejectedValueOnce(result);
  await act(async () => {
    resendButton().click();
  });
}

/** One interval tick after `ms` passed with no tick: a background tab, or a sleeping laptop. */
function sleepThenTick(ms: number) {
  vi.setSystemTime(Date.now() + ms);
  act(() => vi.advanceTimersByTime(1000));
}

describe('web login after too many login codes', () => {
  it('a sent code holds the resend for one minute, shown as a clock', async () => {
    await sendCode('ok');
    expect(resendButton().textContent).toBe('auth.resend_code (1:00)');
    expect(resendButton().disabled).toBe(true);
    expect(subtitle()).toBe(`auth.otp_sent_to ${DISPLAY_PHONE}`);
    expect(alertText()).toBeNull();
  });

  it('the day cap: a clock in hours, the wait in hours, and no "we sent you a code"', async () => {
    await sendCode(rateLimited(86_400));
    expect(resendButton().textContent).toBe('auth.resend_code (24:00:00)');
    expect(resendButton().disabled).toBe(true);
    expect(alertText()).toBe('auth.otp_rate_limited_wait_hours {"count":24}');
    expect(subtitle()).toBe(`auth.otp_subtitle_existing_code {"phone":"${DISPLAY_PHONE}"}`);
  });

  it('a wait over a day is cut to a day', async () => {
    await sendCode(rateLimited(10 * 86_400));
    expect(resendButton().textContent).toBe('auth.resend_code (24:00:00)');
    expect(alertText()).toBe('auth.otp_rate_limited_wait_hours {"count":24}');
  });

  it('a malformed Retry-After waits one minute, then the resend turns back on', async () => {
    await sendCode(rateLimited(Number.POSITIVE_INFINITY));
    expect(resendButton().textContent).toBe('auth.resend_code (1:00)');
    expect(alertText()).toBe('auth.otp_rate_limited_wait_minutes {"count":1}');

    act(() => vi.advanceTimersByTime(60_000));
    expect(resendButton().textContent).toBe('auth.resend_code');
    expect(resendButton().disabled).toBe(false);
  });

  it('counts to a deadline: time that passed with the tab asleep counts', async () => {
    await sendCode(rateLimited(600));
    expect(resendButton().textContent).toBe('auth.resend_code (10:00)');
    expect(alertText()).toBe('auth.otp_rate_limited_wait_minutes {"count":10}');

    sleepThenTick(5 * 60_000);
    expect(resendButton().textContent).toBe('auth.resend_code (4:59)');

    sleepThenTick(10 * 60_000);
    expect(resendButton().textContent).toBe('auth.resend_code');
    expect(resendButton().disabled).toBe(false);
  });

  it('a clock set back does not make the wait grow', async () => {
    await sendCode(rateLimited(600));
    // One hour back: a deadline read against the new clock would show 70:00.
    vi.setSystemTime(Date.now() - 3_600_000);
    act(() => vi.advanceTimersByTime(1000));
    expect(resendButton().textContent).toBe('auth.resend_code (10:00)');
    act(() => vi.advanceTimersByTime(1000));
    expect(resendButton().textContent).toBe('auth.resend_code (9:59)');
  });

  it('a resend that goes through clears the wait message and holds one minute', async () => {
    await sendCode(rateLimited(30));
    expect(alertText()).toBe('auth.otp_rate_limited_wait_minutes {"count":1}');
    act(() => vi.advanceTimersByTime(30_000));

    await resend('ok');
    expect(sendOTP).toHaveBeenLastCalledWith(PHONE);
    expect(alertText()).toBeNull();
    expect(resendButton().textContent).toBe('auth.resend_code (1:00)');
    expect(subtitle()).toBe(`auth.otp_sent_to ${DISPLAY_PHONE}`);
  });

  // An answer for a number that is no longer on screen changes nothing (the apps' createOtpSendGate,
  // cross-review R1 of #1291; access reviewer P2 here).
  it('a late 429 for the previous number does not hold the new number', async () => {
    const OTHER = '+5355550188';
    await sendCode('ok');
    act(() => vi.advanceTimersByTime(60_000));
    const lateResend = holdNextSend();
    await act(async () => { resendButton().click(); });

    act(() => button('← auth.change_number').click());
    await sendCode('ok', OTHER);
    expect(resendButton().textContent).toBe('auth.resend_code (1:00)');

    await lateResend.fail(rateLimited(86_400));
    expect(resendButton().textContent).toBe('auth.resend_code (1:00)');
    expect(alertText()).toBeNull();
    expect(subtitle()).toBe('auth.otp_sent_to +53 5555 0188');
  });

  it('a late resend that went through for the previous number does not restart the clock', async () => {
    const OTHER = '+5355550188';
    await sendCode('ok');
    act(() => vi.advanceTimersByTime(60_000));
    const lateResend = holdNextSend();
    await act(async () => { resendButton().click(); });

    act(() => button('← auth.change_number').click());
    await sendCode('ok', OTHER);
    act(() => vi.advanceTimersByTime(30_000));

    await lateResend.ok();
    expect(resendButton().textContent).toBe('auth.resend_code (0:30)');
    expect(container.textContent).not.toContain('auth.resend_success_body');
  });

  it('a number edited while its send is out: the late answer does not open the code step', async () => {
    const pending = holdNextSend();
    typePhone(PHONE);
    await act(async () => { button('auth.send_code').click(); });
    typePhone('+5355550188');
    await pending.fail(rateLimited(86_400));
    expect(container.querySelector('#login-phone')).not.toBeNull();
    expect(alertText()).toBeNull();

    const pendingOk = holdNextSend();
    typePhone(PHONE);
    await act(async () => { button('auth.send_code').click(); });
    typePhone('+5355550188');
    await pendingOk.ok();
    expect(container.querySelector('#login-phone')).not.toBeNull();
  });

  it('a resend that hits the cap says the exact wait', async () => {
    await sendCode('ok');
    act(() => vi.advanceTimersByTime(60_000));

    await resend(rateLimited(7_200));
    expect(resendButton().textContent).toBe('auth.resend_code (2:00:00)');
    expect(alertText()).toBe('auth.otp_rate_limited_wait_hours {"count":2}');
    // A code went out on the first send, so the line stays true, as on the apps' code screen
    // after a resend 429 (cross-review R1).
    expect(subtitle()).toBe(`auth.otp_sent_to ${DISPLAY_PHONE}`);
  });
});
