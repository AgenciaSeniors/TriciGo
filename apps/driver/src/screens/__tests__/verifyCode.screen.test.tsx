// ============================================================
// Driver screens that send a code after the login screen, while login-code
// SMS are paused (00705, #1288):
// - app/(auth)/verify-otp.tsx: "Reenviar código" says the resend is paused.
// - app/onboarding/personal-info.tsx: a driver who signed up with Google types
//   a phone, and it is verified by SMS before the application moves on. The
//   first send and the resend say SMS are paused.
// - app/profile/edit.tsx: changing the phone sends a code; the alert says SMS
//   are paused.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Alert } from 'react-native';
import { router } from 'expo-router';
import Toast from 'react-native-toast-message';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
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
  json,
  smsPausedResponse,
  smsSentResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { User } from '@tricigo/types';
import { useAuthStore } from '@/stores/auth.store';
import { useOnboardingStore } from '@/stores/onboarding.store';
import VerifyOtpScreen from '../../../app/(auth)/verify-otp';
import PersonalInfoScreen from '../../../app/onboarding/personal-info';
import EditProfileScreen from '../../../app/profile/edit';

const RESEND = 'Reenviar código';

// Alone each case takes 10 to 40 ms. With the whole suite running in parallel
// in CI, the first mount of the onboarding screen once went past vitest's
// default 5 s (cross-review pr1434-tg90-early), so these cases get 30 s, like
// the other screen tests that mount a whole screen.
const MOUNT_BUDGET = { timeout: 30_000 };

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  // Reads the screens make on mount that these tests do not look at.
  backend.onPath('/rest/v1/', () => json([]));
  vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
});

describe('driver verify-otp: resend while SMS are paused', MOUNT_BUDGET, () => {
  beforeEach(() => {
    setSearchParams({ phone: '+5350000001' });
  });

  it('can return to the phone field during the resend countdown', async () => {
    await renderScreen(VerifyOtpScreen);
    await press(getButton(tr('auth.change_number')));
    expect(router.back).toHaveBeenCalledOnce();
    expect(backend.calls('send-sms-otp')).toHaveLength(0);
  });

  it('says the resend is paused, inline and in a toast', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(VerifyOtpScreen);
    await advance(60_000);

    await press(getButton(RESEND));

    const message = tr('auth.sms_paused_resend');
    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(screenText()).toContain(message);
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: message }));
  });

  it('any other failure does not say SMS are paused', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(VerifyOtpScreen);
    await advance(60_000);

    await press(getButton(RESEND));

    expect(screenText()).not.toContain(tr('auth.sms_paused_resend'));
  });
});

// A driver who signed up with Google: no phone on the account yet.
const GOOGLE_DRIVER = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'conductor@example.com',
  full_name: 'Juan Pérez',
  phone: null,
  role: 'customer',
} as unknown as User;

function fillPersonalInfo() {
  useOnboardingStore.getState().setPersonalInfo({
    full_name: 'Juan Pérez',
    phone: '50000001',
    email: 'conductor@example.com',
    identity_number: '00010100000',
    province: 'la_habana',
    municipality: 'playa',
    address: 'Calle 23 e/ L y M',
    has_criminal_record: false,
    criminal_record_details: '',
  });
}

describe('driver onboarding: verifying a typed phone while SMS are paused', MOUNT_BUDGET, () => {
  beforeEach(() => {
    useAuthStore.getState().setUser(GOOGLE_DRIVER);
    fillPersonalInfo();
  });

  it('the first send says SMS are paused, and the application does not move on', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(PersonalInfoScreen);

    await press(getButton('Siguiente'));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: tr('auth.sms_paused') }));
    expect(router.push).not.toHaveBeenCalled();
  });

  it('any other failure keeps its own message', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(PersonalInfoScreen);

    await press(getButton('Siguiente'));

    expect(Toast.show).toHaveBeenCalledWith(expect.objectContaining({ type: 'error', text1: tr('auth.send_otp_failed') }));
  });

  it('the resend says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(PersonalInfoScreen);
    await press(getButton('Siguiente'));
    await advance(60_000);

    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')).toHaveLength(2);
    expect(screenText()).toContain(tr('auth.sms_paused_resend'));
  });
});

describe('driver edit profile: changing the phone while SMS are paused', MOUNT_BUDGET, () => {
  beforeEach(() => {
    useAuthStore.getState().setUser({
      ...GOOGLE_DRIVER,
      phone: '+5350000001',
      role: 'driver',
    } as unknown as User);
  });

  it('the alert says SMS are paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(EditProfileScreen);

    await typeInto(getField(tr('profile.phone')), '+5350000002');
    await press(getButton(tr('save')));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000002' });
    expect(Alert.alert).toHaveBeenCalledWith('Error', tr('auth.sms_paused'));
  });

  it('any other failure keeps the generic alert', async () => {
    backend.onFunction('send-sms-otp', () => new Response('{"error":"boom"}', { status: 500 }));
    await renderScreen(EditProfileScreen);

    await typeInto(getField(tr('profile.phone')), '+5350000002');
    await press(getButton(tr('save')));

    expect(Alert.alert).toHaveBeenCalledWith('Error', tr('errors.generic'));
  });
});

describe('driver verify-otp: opened from the login after a 429 (#1299)', MOUNT_BUDGET, () => {
  beforeEach(() => {
    setSearchParams({ phone: '+5350000001', wait: '480' });
  });

  it('asks for the last code that arrived and holds the resend for the rest of the wait', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyOtpScreen);

    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+5350000001' }));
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
