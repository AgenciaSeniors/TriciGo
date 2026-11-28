// ============================================================
// Rider screens that send a code after the login screen, while login-code SMS
// are paused (00705, #1288):
// - app/(auth)/verify-otp.tsx: "Reenviar código" says the resend is paused,
//   and that a code that already arrived still works.
// - app/(auth)/verify-phone.tsx (linking a phone to a Google/Apple account):
//   the first send and the resend say SMS are paused.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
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
import VerifyOtpScreen from '../../../app/(auth)/verify-otp';
import VerifyPhoneScreen from '../../../app/(auth)/verify-phone';

const RESEND = 'Reenviar código';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
});

describe('rider verify-otp: resend while SMS are paused', () => {
  beforeEach(() => {
    setSearchParams({ phone: '+5352345678' });
  });

  it('says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(VerifyOtpScreen);
    // "Reenviar código" waits 60 s after the first send.
    await advance(60_000);

    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5352345678' });
    expect(screenText()).toContain(tr('auth.sms_paused_resend'));
    expect(screenText()).not.toContain(tr('errors.generic'));
  });

  it('any other failure keeps the generic message', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(VerifyOtpScreen);
    await advance(60_000);

    await press(getButton(RESEND));

    expect(screenText()).toContain(tr('errors.generic'));
    expect(screenText()).not.toContain(tr('auth.sms_paused_resend'));
  });
});

describe('rider verify-phone: linking a phone while SMS are paused', () => {
  it('the first send says SMS are paused, and stays on the number step', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(VerifyPhoneScreen);

    await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '52345678');
    await press(getButton('Enviar código'));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5352345678' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('errors.generic'));
    expect(queryAllButtons(RESEND)).toHaveLength(0);
  });

  it('the resend says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyPhoneScreen);
    await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '52345678');
    await press(getButton('Enviar código'));
    await advance(60_000);

    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')).toHaveLength(2);
    expect(screenText()).toContain(tr('auth.sms_paused_resend'));
    expect(screenText()).not.toContain(tr('errors.generic'));
  });
});

describe('rider verify-otp: opened from the login after a 429 (#1299)', () => {
  beforeEach(() => {
    setSearchParams({ phone: '+5352345678', wait: '480' });
  });

  it('asks for the last code that arrived and holds the resend for the rest of the wait', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyOtpScreen);

    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+5352345678' }));
    expect(isDisabled(getButton(`${RESEND} (8:00)`))).toBe(true);

    await advance(479_000);
    expect(isDisabled(getButton(`${RESEND} (0:01)`))).toBe(true);

    await advance(1_000);
    expect(isDisabled(getButton(RESEND))).toBe(false);
    expect(backend.calls('send-sms-otp')).toHaveLength(0);
  });

  it('a resend that gets a 429 says the exact wait and holds the button for it', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(3 * 3600));
    await renderScreen(VerifyOtpScreen);
    await advance(480_000);

    await press(getButton(RESEND));

    expect(screenText()).toContain(tr('auth.otp_rate_limited_wait_hours', { count: 3 }));
    expect(isDisabled(getButton(`${RESEND} (3:00:00)`))).toBe(true);
  });
});
