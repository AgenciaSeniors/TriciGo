// ============================================================
// Driver login (app/(auth)/login.tsx) and the login-code SMS brake (00705).
//
// While login-code SMS are paused, the driver is pointed to "Continuar con mi
// correo", which opens the driver's own account (Google would make a new,
// empty one: #1288). After a 429 the screen says how long to wait and keeps
// "Enviar código" off until the wait ends, unless the number changes; a 429
// for the previous number does not block the new one (#1291).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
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

const PHONE_FIELD = 'Número de teléfono';
const SEND = 'Enviar código';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

async function sendCodeFor(phone: string) {
  await typeInto(getField(PHONE_FIELD), phone);
  await press(getButton(SEND));
}

describe('driver login: login-code SMS paused', () => {
  it('points to the email login instead of a generic error', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    const message = tr('auth.sms_paused_email_login');
    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5352345678' });
    expect(screenText()).toContain(message);
    expect(screenText()).not.toContain(tr('errors.generic'));
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: message }));
    expect(router.push).not.toHaveBeenCalled();
    expect(isDisabled(getButton(SEND))).toBe(false);
  });

  it('the email login it points to is on the screen', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);
    await sendCodeFor('52345678');

    await press(getButton(tr('auth.sign_in_email')));

    expect(router.push).toHaveBeenCalledWith('/(auth)/email-login');
  });

  it('any other failure keeps the generic message', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(screenText()).toContain(tr('errors.generic'));
    expect(screenText()).not.toContain(tr('auth.sms_paused_email_login'));
  });

  it('a code that was sent goes on to verify-otp', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    expect(router.push).toHaveBeenCalledWith({ pathname: '/(auth)/verify-otp', params: { phone: '+5352345678' } });
  });
});

describe('driver login: too many codes (429)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
  });

  it('shows the wait in minutes and keeps the button off until it ends', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);

    await sendCodeFor('52345678');

    const message = tr('auth.otp_rate_limited_wait_minutes', { count: 10 });
    expect(screenText()).toContain(message);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: message }));
    expect(isDisabled(getButton(SEND))).toBe(true);

    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(1);

    await advance(599_000);
    expect(isDisabled(getButton(SEND))).toBe(true);

    await advance(1_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(screenText()).not.toContain(message);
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

describe('driver login: after a 429, the offer to type a code that already arrived (#1299)', () => {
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
