// ============================================================
// Web pages that send a login code, while login-code SMS are paused (00705,
// #1288). send-sms-otp answers 503 `reason: 'sms_paused'`, and the page says so
// instead of its generic "could not send" message:
// - /login: the first send and the resend.
// - /verify-phone (linking a phone to a Google/Apple account): the same two.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance,
  getButton,
  getField,
  isDisabled,
  press,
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

const navigation = vi.hoisted(() => ({
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() },
}));

vi.mock('next/navigation', () => ({
  useRouter: () => navigation.router,
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/login',
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const auth = vi.hoisted(() => ({
  state: { user: null as { id: string } | null, isAuthenticated: false, isLoading: false, signOut: async () => undefined },
}));

vi.mock('@/app/providers', () => ({
  useAuth: () => auth.state,
}));

vi.mock('@/lib/webDevice', () => ({
  registerWebLoginDevice: vi.fn(),
}));

import LoginPage from '@/app/login/page';
import VerifyPhonePage from '@/app/verify-phone/page';

const PHONE_FIELD = '+53 5XXXXXXX o 6XXXXXXX';
// +53 is outside the field of /verify-phone (TG-130).
const VERIFY_FIELD = '5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar código';
const RESEND = 'Reenviar código';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
});

describe('web /login while login-code SMS are paused', () => {
  beforeEach(() => {
    auth.state = { ...auth.state, user: null, isAuthenticated: false, isLoading: false };
  });

  it('the first send says SMS are paused, and stays on the number step', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginPage);

    await typeInto(getField(PHONE_FIELD), '+5350000001');
    await press(getButton(SEND));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('auth.send_otp_failed'));
    expect(() => getField('000000')).toThrow();
  });

  it('any other failure keeps "could not send"', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(LoginPage);

    await typeInto(getField(PHONE_FIELD), '+5350000001');
    await press(getButton(SEND));

    expect(screenText()).toContain(tr('auth.send_otp_failed'));
    expect(screenText()).not.toContain(tr('auth.sms_paused'));
  });

  it('the resend says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginPage);
    await typeInto(getField(PHONE_FIELD), '+5350000001');
    await press(getButton(SEND));
    await advance(60_000);

    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')).toHaveLength(2);
    expect(screenText()).toContain(tr('auth.sms_paused_resend'));
  });

  it('a 429 moves on to the code step with the resend held for the wait', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginPage);

    await typeInto(getField(PHONE_FIELD), '+5350000001');
    await press(getButton(SEND));

    // The exact wait, a clock on the button, and no "we sent you a code" (#1301).
    expect(screenText()).toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+5350000001' }));
    expect(screenText()).not.toContain(tr('auth.otp_sent_to'));
    expect(isDisabled(getButton(`${RESEND} (10:00)`))).toBe(true);
  });
});

describe('web /verify-phone while login-code SMS are paused', () => {
  beforeEach(() => {
    auth.state = { ...auth.state, user: { id: '11111111-1111-4111-8111-111111111111' }, isAuthenticated: true, isLoading: false };
  });

  it('the first send says SMS are paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(VerifyPhonePage);

    await typeInto(getField(VERIFY_FIELD), '50000001');
    await press(getButton(SEND));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('errors.generic'));
  });

  it('the resend says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyPhonePage);
    await typeInto(getField(VERIFY_FIELD), '50000001');
    await press(getButton(SEND));
    await advance(60_000);

    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')).toHaveLength(2);
    expect(screenText()).toContain(tr('auth.sms_paused_resend'));
  });
});
