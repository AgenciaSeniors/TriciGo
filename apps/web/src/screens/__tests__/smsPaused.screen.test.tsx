// ============================================================
// Web pages that send a login code, while login-code SMS are paused (00705,
// #1288). send-sms-otp answers 503 `reason: 'sms_paused'`, and the page says so
// instead of its generic "could not send" message:
// - /login: the first send and the resend.
// - /verify-phone (linking a phone to a Google/Apple account): the same two.
//
// And what a 429 holds (TG-130, Codex review of #1441): on /login, after the
// day's codes for other countries ran out, the page stays on the number and
// "Enviar código" stays off for that number only; /verify-phone does the same
// after any 429, and a 429 that arrives after the number was edited belongs to
// the old number and shows nothing.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  advance,
  flush,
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
const ABROAD = '+447700900123';

/** The next send-sms-otp stays out until the test answers it. */
function holdNextSend(): (response: Response) => Promise<void> {
  let answer!: (response: Response) => void;
  backend.onFunction('send-sms-otp', () => new Promise<Response>((resolve) => { answer = resolve; }));
  return async (response) => {
    answer(response);
    await flush();
  };
}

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
    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+53 5000 0001' }));
    expect(screenText()).not.toContain(tr('auth.otp_sent_to'));
    expect(isDisabled(getButton(`${RESEND} (10:00)`))).toBe(true);
  });
});

describe("web /login after the day's codes for other countries ran out", () => {
  beforeEach(() => {
    auth.state = { ...auth.state, user: null, isAuthenticated: false, isLoading: false };
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200, 'foreign_daily_cap'));
  });

  async function hitTheCap() {
    await renderScreen(LoginPage);
    await typeInto(getField(PHONE_FIELD), ABROAD);
    await press(getButton(SEND));
    expect(screenText()).toContain(tr('auth.foreign_codes_used_up_hours', { count: 2 }));
  }

  it('"Enviar código" stays off for that number until the wait ends', async () => {
    await hitTheCap();
    // Another tap sends nothing: the button is off and says how long is left.
    await press(getButton(new RegExp(`^${SEND}`)));
    expect(backend.calls('send-sms-otp')).toHaveLength(1);
    expect(isDisabled(getButton(`${SEND} (2:00:00)`))).toBe(true);

    // Counted to a deadline: two hours with the tab asleep, then one tick.
    vi.setSystemTime(Date.now() + 7_200_000);
    await advance(1_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(2);
  });

  it('a Cuban mobile is sent at once', async () => {
    await hitTheCap();
    await typeInto(getField(PHONE_FIELD), '+5350000001');
    expect(isDisabled(getButton(SEND))).toBe(false);

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: ABROAD }, { phone: '+5350000001' }]);
    expect(screenText()).toContain(tr('auth.otp_sent_to'));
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

describe('web /verify-phone with a number edited while its send is out', () => {
  beforeEach(() => {
    auth.state = { ...auth.state, user: { id: '11111111-1111-4111-8111-111111111111' }, isAuthenticated: true, isLoading: false };
  });

  it('a late 429 for the number before shows no message, no offer and no wait for the new one', async () => {
    await renderScreen(VerifyPhonePage);
    const answer = holdNextSend();
    await typeInto(getField(VERIFY_FIELD), ABROAD);
    await press(getButton(SEND));
    await typeInto(getField(VERIFY_FIELD), '50000001');
    await answer(rateLimitedResponse(7_200, 'foreign_daily_cap'));

    expect(screenText()).not.toContain(tr('auth.foreign_codes_used_up_hours', { count: 2 }));
    expect(queryAllButtons(tr('auth.have_code_enter_it'))).toHaveLength(0);
    expect(getField(VERIFY_FIELD).value).toBe('50000001');

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: ABROAD }, { phone: '+5350000001' }]);
    expect(isDisabled(getButton(`${RESEND} (1:00)`))).toBe(true);
  });

  it('a late answer that went through does not open the code step for the number before', async () => {
    await renderScreen(VerifyPhonePage);
    const answer = holdNextSend();
    await typeInto(getField(VERIFY_FIELD), ABROAD);
    await press(getButton(SEND));
    await typeInto(getField(VERIFY_FIELD), '50000001');
    await answer(smsSentResponse());

    expect(getField(VERIFY_FIELD).value).toBe('50000001');
    expect(() => getField('000000')).toThrow();
  });
});

describe('web /verify-phone after a 429', () => {
  beforeEach(() => {
    auth.state = { ...auth.state, user: { id: '11111111-1111-4111-8111-111111111111' }, isAuthenticated: true, isLoading: false };
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(120, 'foreign_daily_cap'));
  });

  async function hitTheCap() {
    await renderScreen(VerifyPhonePage);
    await typeInto(getField(VERIFY_FIELD), ABROAD);
    await press(getButton(SEND));
    expect(screenText()).toContain(tr('auth.foreign_codes_used_up_minutes', { count: 2 }));
  }

  it('"Enviar código" stays off for that number until the wait ends', async () => {
    await hitTheCap();
    // Another tap sends nothing: the button is off and says how long is left.
    await press(getButton(new RegExp(`^${SEND}`)));
    expect(backend.calls('send-sms-otp')).toHaveLength(1);
    expect(isDisabled(getButton(`${SEND} (2:00)`))).toBe(true);

    await advance(120_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(2);
  });

  // Counted to a deadline, not by ticks: a background tab runs its timers late, and a counter
  // that loses one second per tick would come back hours behind (Codex review of #1441, R3).
  it('with the tab asleep for the whole wait, the first tick back turns "Enviar código" on', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200));
    await renderScreen(VerifyPhonePage);
    await typeInto(getField(VERIFY_FIELD), ABROAD);
    await press(getButton(SEND));
    expect(isDisabled(getButton(`${SEND} (2:00:00)`))).toBe(true);

    // Two hours pass with no timer running, then one tick.
    vi.setSystemTime(Date.now() + 7_200_000);
    await advance(1_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(2);
  });

  it('the same on the code step: after the whole wait asleep, the first tick back turns "Reenviar código" on', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200));
    await renderScreen(VerifyPhonePage);
    await typeInto(getField(VERIFY_FIELD), ABROAD);
    await press(getButton(SEND));
    await press(getButton(tr('auth.have_code_enter_it')));
    expect(isDisabled(getButton(`${RESEND} (2:00:00)`))).toBe(true);

    vi.setSystemTime(Date.now() + 7_200_000);
    await advance(1_000);
    expect(isDisabled(getButton(RESEND))).toBe(false);
  });

  it('a Cuban mobile is sent at once', async () => {
    await hitTheCap();
    await typeInto(getField(VERIFY_FIELD), '50000001');
    expect(isDisabled(getButton(SEND))).toBe(false);

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: ABROAD }, { phone: '+5350000001' }]);
    expect(isDisabled(getButton(`${RESEND} (1:00)`))).toBe(true);
  });
});
