// ============================================================
// Rider login (app/(auth)/login.tsx) and the login-code SMS brake (00705).
//
// send-sms-otp answers 503 `reason: 'sms_paused'` while the team has paused
// login-code SMS, and 429 with Retry-After when a number asked for too many
// codes. The screen has to say so (#1288, #1291) and, after a 429, keep
// "Enviar código" off until the wait ends, unless the number changes. A 429
// that arrives after the number changed belongs to the old number and must
// not block the new one (createOtpSendGate, packages/utils/src/otpWait.ts).
//
// The screen runs against a fake backend that answers over HTTP like the Edge
// Function, so the error it reacts to comes from the real authService.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import {
  advance,
  getButton,
  getField,
  isDisabled,
  press,
  queryAllButtons,
  renderScreen,
  screenText,
  typeInto,
} from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  rateLimitedResponse,
  smsPausedResponse,
  smsSentResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import LoginScreen from '../../../app/(auth)/login';

const PHONE_FIELD = '5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar código';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

async function sendCodeFor(phone: string) {
  await typeInto(getField(PHONE_FIELD), phone);
  await press(getButton(SEND));
}

describe('rider login: login-code SMS paused', () => {
  it('says SMS are paused, and stays on the login', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(backend.calls('send-sms-otp')).toHaveLength(1);
    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5352345678' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('errors.generic'));
    expect(router.push).not.toHaveBeenCalled();
    // A pause is not a wait the screen can count down: the button stays on.
    expect(isDisabled(getButton(SEND))).toBe(false);
  });

  it('any other failure keeps the generic message', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(screenText()).toContain(tr('errors.generic'));
    expect(screenText()).not.toContain(tr('auth.sms_paused'));
  });

  it('a code that was sent goes on to verify-otp', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(router.push).toHaveBeenCalledWith({ pathname: '/(auth)/verify-otp', params: { phone: '+5352345678' } });
  });
});

describe('rider login: too many codes (429)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
  });

  it('shows the wait in minutes and keeps the button off until it ends', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(screenText()).toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
    expect(isDisabled(getButton(SEND))).toBe(true);

    // A press while it is off sends nothing.
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(1);

    await advance(599_000);
    expect(isDisabled(getButton(SEND))).toBe(true);

    await advance(1_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(screenText()).not.toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
  });

  it('shows the wait in hours when it is long', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(5 * 3600));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(screenText()).toContain(tr('auth.otp_rate_limited_wait_hours', { count: 5 }));
    expect(isDisabled(getButton(SEND))).toBe(true);
  });

  it('changing the number turns the button back on', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('52345678');
    expect(isDisabled(getButton(SEND))).toBe(true);

    await typeInto(getField(PHONE_FIELD), '53456789');

    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(screenText()).not.toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
  });

  it('a 429 that arrives after the number changed does not block the new number', async () => {
    let answer!: (r: Response) => void;
    backend.onFunction('send-sms-otp', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');
    await typeInto(getField(PHONE_FIELD), '53456789');
    answer(rateLimitedResponse(600));
    await advance(0);

    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(screenText()).not.toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
  });
});

describe('rider login: after a 429, the offer to type a code that already arrived (#1299)', () => {
  const OFFER = () => tr('auth.have_code_enter_it');

  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
  });

  it('opens the code screen for that number with what is left of the wait', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    expect(queryAllButtons(OFFER())).toHaveLength(0);

    await sendCodeFor('52345678');
    await advance(120_000);
    await press(getButton(OFFER()));

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(auth)/verify-otp',
      params: { phone: '+5352345678', wait: '480' },
    });
  });

  it('a double tap opens one code screen', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('52345678');

    await press(getButton(OFFER()));
    await press(getButton(OFFER()));

    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('goes away when the number changes and when the wait ends', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('52345678');
    expect(queryAllButtons(OFFER())).toHaveLength(1);

    await typeInto(getField(PHONE_FIELD), '53456789');
    expect(queryAllButtons(OFFER())).toHaveLength(0);

    await press(getButton(SEND));
    expect(queryAllButtons(OFFER())).toHaveLength(1);
    await advance(600_000);
    expect(queryAllButtons(OFFER())).toHaveLength(0);
  });

  it('is not offered while SMS are paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(queryAllButtons(OFFER())).toHaveLength(0);
  });
});
