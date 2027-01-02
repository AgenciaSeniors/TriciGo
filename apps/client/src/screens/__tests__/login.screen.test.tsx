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

import { act } from 'react';
import { Dimensions } from 'react-native';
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
  typeInto, waitFor,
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

it('uses the short local phone example with large text at 320 points', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await renderScreen(LoginScreen);
    expect(getField('5XXXXXXX').getAttribute('placeholder')).toBe('5XXXXXXX');
    expect(document.querySelector('[placeholder="5XXXXXXX o 6XXXXXXX"]')).toBeNull();
  } finally { dimensions.mockRestore(); }
});

async function sendCodeFor(phone: string) {
  await typeInto(getField(PHONE_FIELD), phone);
  await press(getButton(SEND));
}

describe('rider login: login-code SMS paused', () => {
  it('says SMS are paused, and stays on the login', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');

    expect(backend.calls('send-sms-otp')).toHaveLength(1);
    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('errors.generic'));
    expect(router.push).not.toHaveBeenCalled();
    // A pause is not a wait the screen can count down: the button stays on.
    expect(isDisabled(getButton(SEND))).toBe(false);
  });

  it('any other failure keeps the generic message', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');

    expect(screenText()).toContain(tr('errors.generic'));
    expect(screenText()).not.toContain(tr('auth.sms_paused'));
  });

  it('a code that was sent goes on to verify-otp', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');

    expect(router.push).toHaveBeenCalledWith({ pathname: '/(auth)/verify-otp', params: { phone: '+5350000001' } });
  });
});

describe('rider login: too many codes (429)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
  });

  it('shows the wait in minutes and keeps the button off until it ends', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');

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

    await sendCodeFor('50000001');

    expect(screenText()).toContain(tr('auth.otp_rate_limited_wait_hours', { count: 5 }));
    expect(isDisabled(getButton(SEND))).toBe(true);
  });

  it('changing the number turns the button back on', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('50000001');
    expect(isDisabled(getButton(SEND))).toBe(true);

    await typeInto(getField(PHONE_FIELD), '50000002');

    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(screenText()).not.toContain(tr('auth.otp_rate_limited_wait_minutes', { count: 10 }));
  });

  it('a 429 that arrives after the number changed does not block the new number', async () => {
    let answer!: (r: Response) => void;
    backend.onFunction('send-sms-otp', () => new Promise<Response>((resolve) => { answer = resolve; }));
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');
    await typeInto(getField(PHONE_FIELD), '50000002');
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

    await sendCodeFor('50000001');
    await advance(120_000);
    await press(getButton(OFFER()));

    expect(router.push).toHaveBeenCalledTimes(1);
    expect(router.push).toHaveBeenCalledWith({
      pathname: '/(auth)/verify-otp',
      params: { phone: '+5350000001', wait: '480' },
    });
  });

  it('a double tap opens one code screen', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('50000001');

    await press(getButton(OFFER()));
    await press(getButton(OFFER()));

    expect(router.push).toHaveBeenCalledTimes(1);
  });

  it('goes away when the number changes and when the wait ends', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(600));
    await renderScreen(LoginScreen);
    await sendCodeFor('50000001');
    expect(queryAllButtons(OFFER())).toHaveLength(1);

    await typeInto(getField(PHONE_FIELD), '50000002');
    expect(queryAllButtons(OFFER())).toHaveLength(0);

    await press(getButton(SEND));
    expect(queryAllButtons(OFFER())).toHaveLength(1);
    await advance(600_000);
    expect(queryAllButtons(OFFER())).toHaveLength(0);
  });

  it('is not offered while SMS are paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(LoginScreen);

    await sendCodeFor('50000001');

    expect(queryAllButtons(OFFER())).toHaveLength(0);
  });
});

describe('rider login: a number from another country (TG-130)', () => {
  const ABROAD = () => tr('auth.phone_use_abroad');
  const CUBAN = () => tr('auth.phone_use_cuban');

  it('the switch takes +53 away, and the code goes to the number with its own country code', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginScreen);
    expect(screenText()).toContain('+53');

    await press(getButton(ABROAD()));
    expect(getField(PHONE_FIELD).value).toBe('+');
    expect(screenText()).not.toContain('+53');
    expect(screenText()).toContain(tr('auth.phone_abroad_hint'));

    await sendCodeFor('+34 612 345 678');
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+34612345678' }]);
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(auth)/verify-otp', params: { phone: '+34612345678' } });
  });

  it.each(['50000001', '+53 5000 0001', '5350000001'])('%s is a Cuban mobile', async (typed) => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(LoginScreen);
    await sendCodeFor(typed);
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+5350000001' }]);
    expect(screenText()).toContain('+53');
  });

  // No country code, half a number, and +51 234567, which the database would read as a Cuban mobile.
  it.each(['612345678', '+346123', '+51234567'])('%s is not sent, and the screen says how to write it', async (typed) => {
    await renderScreen(LoginScreen);
    await sendCodeFor(typed);
    expect(backend.calls('send-sms-otp')).toHaveLength(0);
    expect(screenText()).toContain(tr('errors.contact_phone_invalid'));
  });

  it("with the day's codes for other countries used up, it says so and a Cuban mobile still works", async () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(5 * 3600, 'foreign_daily_cap'));
    await renderScreen(LoginScreen);
    await press(getButton(ABROAD()));
    await sendCodeFor('+34612345678');

    const message = tr('auth.foreign_codes_used_up_hours', { count: 5 });
    expect(screenText()).toContain(message);
    expect(screenText()).not.toContain(tr('auth.otp_rate_limited_wait_hours', { count: 5 }));
    expect(isDisabled(getButton(SEND))).toBe(true);

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(CUBAN()));
    expect(screenText()).not.toContain(message);
    await sendCodeFor('50000001');
    expect(router.push).toHaveBeenCalledWith({ pathname: '/(auth)/verify-otp', params: { phone: '+5350000001' } });
  });
});


describe('rider login: integrated phone prefix (TG-104)', { timeout: 30_000 }, () => {
  it('puts +53 inside the field and draws no flag', async () => {
    await renderScreen(LoginScreen);
    expect(getField(PHONE_FIELD).parentElement?.textContent).toContain('+53');
    expect(screenText()).not.toContain('🇨🇺');
    expect(document.querySelector('[data-icon="Ionicons:flag"]')).toBeNull();
  });
});

// TG-483: the photo runs behind the status bar, whose icons are white. Once the page
// scrolls, a band of the sky's colour has to be there, or they are white on white.
describe('rider login: the photo of the header', () => {
  const byId = (id: string) => document.querySelector<HTMLElement>(`[data-testid="${id}"]`)!;

  it('fills the header behind the logo, and is not something to stop at', async () => {
    await renderScreen(LoginScreen);

    const photo = byId('login-photo');
    // React Native puts the pixels of the file under the style of an Image: with only one of the
    // two sizes, the photo came out three times larger on a phone. jsdom has no such default.
    expect([photo.style.width, photo.style.height]).toEqual(['100%', '100%']);
    const box = photo.parentElement!;
    expect([box.style.position, box.style.left, box.style.right, box.style.bottom]).toEqual(['absolute', '0px', '0px', '0px']);
    const header = box.parentElement!;
    expect(header.style.paddingBottom).toBe('38.5%');
    expect(photo.getAttribute('aria-label')).toBeNull();
    expect(header.textContent).toContain(tr('auth.tagline'));
  });

  // The keyboard opened by itself and covered "Enviar código", Google and Apple on an iPhone 17.
  it('opens with every way in to choose from, and no keyboard over them', async () => {
    await renderScreen(LoginScreen);
    await waitFor(() => expect(document.querySelector('input')).not.toBeNull());
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(document.activeElement).toBe(document.body);
  });

  it('gives the status bar the colour of the sky only after scrolling', async () => {
    await renderScreen(LoginScreen);
    const band = byId('login-status-bar');
    expect(getComputedStyle(band).backgroundColor).toBe('rgb(155, 37, 6)');
    expect(Number(band.style.opacity)).toBe(0);

    const scroller = band.previousElementSibling as HTMLElement;
    await act(async () => {
      Object.defineProperty(scroller, 'scrollTop', { configurable: true, value: 200 });
      scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
    });
    expect(Number(band.style.opacity)).toBe(1);
  });
});
