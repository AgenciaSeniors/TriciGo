// ============================================================
// Rider screens that send a code after the login screen, while login-code SMS
// are paused (00705, #1288):
// - app/(auth)/verify-otp.tsx: "Reenviar código" says the resend is paused,
//   and that a code that already arrived still works.
// - app/(auth)/verify-phone.tsx (linking a phone to a Google/Apple account):
//   the first send and the resend say SMS are paused.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { router } from 'expo-router';
import { CommonActions, StackActions } from '@react-navigation/native';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import {
  advance,
  flush,
  getByText,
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
  json,
  rateLimitedResponse,
  smsPausedResponse,
  smsSentResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import VerifyOtpScreenComponent from '../../../app/(auth)/verify-otp';
import {
  attemptRemove,
  dispatchNavigation,
  dispatchNested,
  focusedNestedRoute,
  redirectsIssued,
  withNestedOtpNavigation,
  withOtpNavigation,
} from './otpNavigation';
import { useAuthStore } from '@/stores/auth.store';
import VerifyPhoneScreen from '../../../app/(auth)/verify-phone';

// Keep the real removal hook without loading the native package shell in jsdom.
vi.mock('@react-navigation/native', () => vi.importActual('@react-navigation/core'));

const RESEND = 'Reenviar código';
const VerifyOtpScreen = withOtpNavigation(VerifyOtpScreenComponent);

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
  vi.useFakeTimers({ now: new Date('2026-11-28T15:00:00Z') });
});

describe('rider verify-otp: changing number during verification', { timeout: 30_000 }, () => {
  it('reaches tabs on SIGNED_IN while the accepted code still waits for the profile', async () => {
    setSearchParams({ phone: '+5350000001' });
    const user = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001' };
    // Reuse the fake backend's valid token and /auth/user response for the OTP result.
    await backend.signIn(user);
    const { data: { session } } = await backend.client.auth.getSession();
    backend.onPath('/auth/v1/logout', () => json({}));
    await backend.client.auth.signOut({ scope: 'local' });
    backend.onFunction('verify-otp', () => json({ session }));

    let finishProfile!: (response: Response) => void;
    const profileResponse = new Promise<Response>((resolve) => { finishProfile = resolve; });
    let profileRequested = false;
    backend.onPath('/rest/v1/users', () => {
      profileRequested = true;
      return profileResponse;
    });
    let loadingAtRedirect = false;
    // Exercise the real Supabase event, with the deferred redirect used by auth guards.
    const { data: { subscription } } = backend.client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN') setTimeout(() => {
        loadingAtRedirect = isDisabled(getButton(tr('auth.verify')));
        dispatchNavigation(StackActions.replace('(tabs)'));
      }, 0);
    });
    try {
      await renderScreen(VerifyOtpScreen);
      await typeInto(getField('000000'), '123456');

      expect(profileRequested).toBe(true);
      expect(loadingAtRedirect).toBe(true);
      expect(screenText()).toBe('Tabs destination');
      expect(document.querySelector('input')).toBeNull();
      const { data } = await backend.client.auth.getSession();
      expect(data.session?.user.id).toBe(user.id);
    } finally {
      subscription.unsubscribe();
      finishProfile(json(user));
      await flush();
    }
    expect(screenText()).toBe('Tabs destination');
  });

  it.each([CommonActions.goBack(), StackActions.pop(1), StackActions.popToTop()])(
    'blocks $type while verification is pending and allows it after failure', async (action) => {
      setSearchParams({ phone: '+5350000001' });
      let finishVerification!: (response: Response) => void;
      backend.onFunction('verify-otp', () => new Promise<Response>((resolve) => {
        finishVerification = resolve;
      }));
      await renderScreen(VerifyOtpScreen);
      await typeInto(getField('000000'), '123456');
      expect(backend.calls('verify-otp')).toHaveLength(1);

      try {
        expect(await attemptRemove(action)).toBe('verify-otp');
      } finally {
        finishVerification(json({ error: 'Incorrect code', reason: 'invalid' }, { status: 400 }));
        await flush();
      }

      expect(screenText()).toContain(tr('auth.otp_incorrect'));
      expect(await attemptRemove(action)).toBe('login');
    },
  );

  it.each([
    StackActions.replace('(tabs)'),
    CommonActions.reset({ index: 0, routes: [{ name: '(tabs)' }] }),
    CommonActions.navigate('(tabs)'),
  ])('allows $type to reach tabs while verification is pending', async (action) => {
    setSearchParams({ phone: '+5350000001' });
    let finishVerification!: (response: Response) => void;
    backend.onFunction('verify-otp', () => new Promise<Response>((resolve) => {
      finishVerification = resolve;
    }));
    await renderScreen(VerifyOtpScreen);
    await typeInto(getField('000000'), '123456');
    expect(backend.calls('verify-otp')).toHaveLength(1);
    expect(isDisabled(getButton(tr('auth.verify')))).toBe(true);

    try {
      expect(await attemptRemove(action)).toBe('(tabs)');
      expect(screenText()).toBe('Tabs destination');
      expect(document.querySelector('input')).toBeNull();
    } finally {
      finishVerification(json({ error: 'Incorrect code', reason: 'invalid' }, { status: 400 }));
      await flush();
    }
  });

  it('cannot go back until the pending verification finishes', async () => {
    setSearchParams({ phone: '+5350000001' });
    let finishVerification!: (response: Response) => void;
    backend.onFunction('verify-otp', () => new Promise<Response>((resolve) => {
      finishVerification = resolve;
    }));
    await renderScreen(VerifyOtpScreen);
    const backButton = () => getByText(tr('auth.back_to_login')).parentElement!;
    expect(isDisabled(backButton())).toBe(false);
    await typeInto(getField('000000'), '123456');
    expect(backend.calls('verify-otp').map((call) => call.body)).toEqual([
      { phone: '+5350000001', code: '123456' },
    ]);

    try {
      await press(backButton());
      expect(router.back).not.toHaveBeenCalled();
      expect(backButton().getAttribute('aria-disabled')).toBe('true');
    } finally {
      finishVerification(json({ error: 'Incorrect code', reason: 'invalid' }, { status: 400 }));
      await flush();
    }

    expect(screenText()).toContain(tr('auth.otp_incorrect'));
    expect(isDisabled(backButton())).toBe(false);
    await press(backButton());
    expect(router.back).toHaveBeenCalledOnce();
  });
});

describe('rider verify-otp: two profile reads race after the code is accepted (TG-325)', { timeout: 30_000 }, () => {
  const profile = {
    id: '11111111-1111-4111-8111-111111111111',
    phone: '+5350000001',
    full_name: 'Prueba Pasajero',
  };
  const NestedVerifyOtp = withNestedOtpNavigation(VerifyOtpScreenComponent, () => {
    const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
    const user = useAuthStore((s) => s.user);
    return { isAuthenticated, phone: user?.phone, fullName: user?.full_name };
  });

  beforeEach(() => {
    redirectsIssued.length = 0;
    useAuthStore.setState({ user: null, isAuthenticated: false, isLoading: false });
  });

  // `listener` is useAuthInit's SIGNED_IN read (getUserById); `handler` is the
  // Verify screen's own getCurrentUser. Each is held until the test lets it finish.
  it.each([['listener', 'handler'], ['handler', 'listener']] as const)(
    'reaches tabs when the %s read finishes before the %s read',
    async (first, second) => {
      setSearchParams({ phone: profile.phone });
      await backend.signIn({ id: profile.id, phone: profile.phone });
      const { data: { session } } = await backend.client.auth.getSession();
      backend.onPath('/auth/v1/logout', () => json({}));
      await backend.client.auth.signOut({ scope: 'local' });
      backend.onFunction('verify-otp', () => json({ session }));

      let finishHandler!: (response: Response) => void;
      const handlerResponse = new Promise<Response>((resolve) => { finishHandler = resolve; });
      backend.onPath('/rest/v1/users', () => handlerResponse);
      let finishListener!: () => void;
      const listenerRead = new Promise<void>((resolve) => { finishListener = resolve; });
      // The real listener defers its read and then sets the user in the store.
      const { data: { subscription } } = backend.client.auth.onAuthStateChange((event) => {
        if (event === 'SIGNED_IN') setTimeout(() => {
          void listenerRead.then(() => useAuthStore.getState().setUser(profile as never));
        }, 0);
      });
      const finish = { listener: () => finishListener(), handler: () => finishHandler(json(profile)) };

      try {
        await renderScreen(NestedVerifyOtp);
        await typeInto(getField('000000'), '123456');
        expect(backend.calls('verify-otp')).toHaveLength(1);
        expect(isDisabled(getButton(tr('auth.verify')))).toBe(true);

        finish[first]();
        await flush();
        await advance(16);
        finish[second]();
        await flush();
        await advance(61_000);

        expect(focusedNestedRoute()).toBe('(tabs)');
        expect(screenText()).toBe('Tabs destination');
        expect(document.querySelector('input')).toBeNull();
        expect(backend.calls('verify-otp')).toHaveLength(1);
        expect(redirectsIssued).toEqual(['/(tabs)']);
      } finally {
        subscription.unsubscribe();
        finishListener();
        finishHandler(json(profile));
        await flush();
      }
    },
  );

  it.each([CommonActions.goBack(), StackActions.pop(1), StackActions.popToTop()])(
    'still blocks $type from the nested stack while verification is pending', async (action) => {
      setSearchParams({ phone: profile.phone });
      let finishVerification!: (response: Response) => void;
      backend.onFunction('verify-otp', () => new Promise<Response>((resolve) => {
        finishVerification = resolve;
      }));
      await renderScreen(NestedVerifyOtp);
      await typeInto(getField('000000'), '123456');
      try {
        await act(async () => { dispatchNested(action); });
        await flush();
        expect(focusedNestedRoute()).toBe('verify-otp');
      } finally {
        finishVerification(json({ error: 'Incorrect code', reason: 'invalid' }, { status: 400 }));
        await flush();
      }
    },
  );
});

describe('rider verify-otp: resend while SMS are paused', () => {
  beforeEach(() => {
    setSearchParams({ phone: '+5350000001' });
  });

  it('says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsPausedResponse());
    await renderScreen(VerifyOtpScreen);
    // "Reenviar código" waits 60 s after the first send.
    await advance(60_000);

    await press(getButton(RESEND));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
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

    await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '50000001');
    await press(getButton('Enviar código'));

    expect(backend.calls('send-sms-otp')[0]!.body).toEqual({ phone: '+5350000001' });
    expect(screenText()).toContain(tr('auth.sms_paused'));
    expect(screenText()).not.toContain(tr('errors.generic'));
    expect(queryAllButtons(RESEND)).toHaveLength(0);
  });

  it('the resend says the resend is paused', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyPhoneScreen);
    await typeInto(getField('5XXXXXXX o 6XXXXXXX'), '50000001');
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
    setSearchParams({ phone: '+5350000001', wait: '480' });
  });

  it('asks for the last code that arrived and holds the resend for the rest of the wait', async () => {
    backend.onFunction('send-sms-otp', () => smsSentResponse());
    await renderScreen(VerifyOtpScreen);

    expect(screenText()).toContain(tr('auth.otp_subtitle_existing_code', { phone: '+53 5000 0001' }));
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
