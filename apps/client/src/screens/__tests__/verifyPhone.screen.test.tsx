// ============================================================
// Rider "verify your phone" (app/(auth)/verify-phone.tsx), where an account made
// with Google or Apple adds its number: a number from another country (TG-130),
// and what the screen says when no code is sent. After a 429 "Enviar código" stays
// off for that number until the wait ends, and an answer that arrives after the
// number was edited belongs to the old number and changes nothing (Codex review of #1441).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Dimensions } from 'react-native';
import { advance, flush, getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import {
  installFakeSupabase,
  json,
  rateLimitedResponse,
  restRowsResponse,
  smsSentResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import VerifyPhoneScreen from '../../../app/(auth)/verify-phone';

const ID = '11111111-1111-4111-8111-111111111111';
const PHONE_FIELD = '5XXXXXXX o 6XXXXXXX';
const SEND = 'Enviar código';
const OFFER = () => tr('auth.have_code_enter_it');

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: ID, email: 'ana@example.com' });
  useAuthStore.setState({ user: { id: ID, full_name: 'Ana', phone: null } as never });
});

it('uses the short local phone example with large text at 320 points', async () => {
  const dimensions = vi.spyOn(Dimensions, 'get').mockReturnValue({ width: 320, height: 640, scale: 2, fontScale: 2 });
  try {
    await renderScreen(VerifyPhoneScreen);
    expect(getField('5XXXXXXX').getAttribute('placeholder')).toBe('5XXXXXXX');
    expect(document.querySelector('[placeholder="5XXXXXXX o 6XXXXXXX"]')).toBeNull();
  } finally { dimensions.mockRestore(); }
});

async function sendCodeFor(phone: string) {
  await typeInto(getField(PHONE_FIELD), phone);
  await press(getButton(SEND));
}

/** The next send-sms-otp stays out until the test answers it. */
function holdNextSend(): (response: Response) => Promise<void> {
  let answer!: (response: Response) => void;
  backend.onFunction('send-sms-otp', () => new Promise<Response>((resolve) => { answer = resolve; }));
  return async (response) => {
    answer(response);
    await flush();
  };
}

describe('rider verify-phone', () => {
  it('confirms and saves a number from another country', async () => {
    const saved: unknown[] = [];
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    backend.onFunction('link-phone', () => json({ success: true }));
    backend.onPath('/rest/v1/users', (req) => {
      if (req.method === 'PATCH') saved.push(req.body);
      return restRowsResponse(req, [{ id: ID, full_name: 'Ana', phone: '+34612345678' }]);
    });
    await renderScreen(VerifyPhoneScreen);

    await press(getButton(tr('auth.phone_use_abroad')));
    expect(screenText()).not.toContain('+53');
    await sendCodeFor('+34 612 345 678');
    await typeInto(getField('000000'), '123456');
    await press(getButton(tr('auth.verify')));

    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+34612345678' }]);
    expect(backend.calls('link-phone').map((c) => c.body)).toEqual([{ phone: '+34612345678', code: '123456' }]);
    expect(saved).toEqual([expect.objectContaining({ phone: '+34612345678' })]);
  });

  it('a pasted +53 stays out of the field, and the number is Cuban', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyPhoneScreen);
    await typeInto(getField(PHONE_FIELD), '+53 50000001');
    expect(getField(PHONE_FIELD).value).toBe('50000001');
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+5350000001' }]);
  });

  it('the code step writes the number in one format, and still sends it raw (TG-102)', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('51234567');
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+5351234567' }]);
    expect(screenText()).toContain('+53 5123 4567');
    expect(screenText()).not.toContain('+5351234567');
  });

  it.each([
    ['foreign_daily_cap', 'auth.foreign_codes_used_up_hours'],
    [undefined, 'auth.otp_rate_limited_wait_hours'],
  ])('after a 429 (%s) it says the wait, and a code that already arrived can be typed', async (reason, key) => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(2 * 3600, reason));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+34612345678');
    expect(screenText()).toContain(tr(key, { count: 2 }));
    expect(screenText()).not.toContain(tr('errors.generic'));

    await press(getButton(OFFER()));
    const resend = getButton(/Reenviar código/);
    expect(resend.textContent).toContain('2:00:00');
    expect(isDisabled(resend)).toBe(true);
    await advance(60_000);
    expect(getButton(/Reenviar código/).textContent).toContain('1:59:00');
  });

  it('changing the number takes the message and the offer away', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(2 * 3600, 'foreign_daily_cap'));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+34612345678');
    expect(queryAllButtons(OFFER())).toHaveLength(1);

    await press(getButton(tr('auth.phone_use_cuban')));
    expect(queryAllButtons(OFFER())).toHaveLength(0);
    expect(screenText()).not.toContain(tr('auth.foreign_codes_used_up_hours', { count: 2 }));
    expect(screenText()).toContain('+53');
  });

  it('a late 429 for the number before an edit shows no message, no offer and no wait for the new one', async () => {
    await renderScreen(VerifyPhoneScreen);
    const answer = holdNextSend();
    await sendCodeFor('+447700900123');
    await typeInto(getField(PHONE_FIELD), '50000001');
    await answer(rateLimitedResponse(7_200, 'foreign_daily_cap'));

    expect(screenText()).not.toContain(tr('auth.foreign_codes_used_up_hours', { count: 2 }));
    expect(queryAllButtons(OFFER())).toHaveLength(0);
    expect(getField(PHONE_FIELD).value).toBe('50000001');

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+447700900123' }, { phone: '+5350000001' }]);
    expect(getButton(/Reenviar código/).textContent).toContain('1:00');
  });

  it('a late answer that went through does not open the code step for the number before', async () => {
    await renderScreen(VerifyPhoneScreen);
    const answer = holdNextSend();
    await sendCodeFor('+447700900123');
    await typeInto(getField(PHONE_FIELD), '50000001');
    await answer(smsSentResponse());

    expect(getField(PHONE_FIELD).value).toBe('50000001');
    expect(() => getField('000000')).toThrow();
  });

  it('after a 429 "Enviar código" stays off for that number until the wait ends', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(120, 'foreign_daily_cap'));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+447700900123');
    expect(screenText()).toContain(tr('auth.foreign_codes_used_up_minutes', { count: 2 }));

    // Another tap sends nothing: the button is off and says how long is left.
    await press(getButton(new RegExp(`^${SEND}`)));
    expect(backend.calls('send-sms-otp')).toHaveLength(1);
    expect(isDisabled(getButton(`${SEND} (2:00)`))).toBe(true);

    await advance(120_000);
    expect(isDisabled(getButton(SEND))).toBe(false);
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp')).toHaveLength(2);
  });

  // The wait counts to a deadline, not by ticks: JS timers stop while the app is in the
  // background, and a counter that loses one second per tick would come back hours behind
  // (Codex review of #1441, R3).
  it('after a 429 with the app asleep for the whole wait, the first tick back turns "Enviar código" on', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+447700900123');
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
    vi.useFakeTimers({ now: new Date('2026-12-10T15:00:00Z') });
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+447700900123');
    await press(getButton(OFFER()));
    expect(isDisabled(getButton('Reenviar código (2:00:00)'))).toBe(true);

    vi.setSystemTime(Date.now() + 7_200_000);
    await advance(1_000);
    expect(isDisabled(getButton('Reenviar código'))).toBe(false);
  });

  it('after a 429 a Cuban mobile is sent at once', async () => {
    backend.onFunction('send-sms-otp', () => rateLimitedResponse(7_200, 'foreign_daily_cap'));
    await renderScreen(VerifyPhoneScreen);
    await sendCodeFor('+447700900123');
    await typeInto(getField(PHONE_FIELD), '50000001');
    expect(isDisabled(getButton(SEND))).toBe(false);

    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await press(getButton(SEND));
    expect(backend.calls('send-sms-otp').map((c) => c.body)).toEqual([{ phone: '+447700900123' }, { phone: '+5350000001' }]);
    expect(getButton(/Reenviar código/).textContent).toContain('1:00');
  });
});
