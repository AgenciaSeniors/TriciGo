// ============================================================
// «Entrar con tu correo» (app/(auth)/email-login.tsx).
//
// The server answers the same with or without an account behind the address, so
// the screen may not promise the link: it says which addresses work (the one
// confirmed in the profile, or the one of the Google or Apple account the driver
// signs in with, TG-3) and what to do when nothing arrives.
// ============================================================

import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { parsePendingLogin, PENDING_LOGIN_STORAGE_KEY } from '@tricigo/utils/authCallback';
import { flush, getButton, getField, isDisabled, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, rateLimitedResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { blurScreens, refocusScreens } from '@tricigo/screen-test/expo-router';
import { tr } from '@tricigo/screen-test/i18n';
import { markLoginStarted } from '@/lib/authLink';
import EmailLoginScreen from '../../../app/(auth)/email-login';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

afterEach(() => {
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

async function pendingLogin() {
  return parsePendingLogin(await AsyncStorage.getItem(PENDING_LOGIN_STORAGE_KEY));
}

async function askFor(email: string) {
  await typeInto(getField(tr('auth.email_input_label')), email);
  await press(getButton(tr('auth.send_email_link')));
}

describe('driver login by e-mail', () => {
  it('says that the address of the Google or Apple account works too', async () => {
    await renderScreen(EmailLoginScreen);
    expect(screenText()).toContain('correo que confirmaste en tu perfil o con el de tu cuenta de Google o Apple');
  });

  it('asks for the driver app link and does not promise it was sent', async () => {
    backend.onFunction('send-login-email-link', () => Response.json({ success: true }));
    await renderScreen(EmailLoginScreen);
    await askFor('ana@example.test');

    expect(backend.calls('send-login-email-link')[0]!.body).toEqual({ email: 'ana@example.test', app: 'driver' });
    expect(screenText()).toContain('Si ana@example.test está confirmado en tu cuenta, te llega un enlace');
    expect(screenText()).toContain('Si no llega, revisa el correo no deseado.');
    expect(screenText()).not.toContain('te llegó un enlace');
  });

  it('keeps the request, login marker and receipt on the submitted address while the draft changes', async () => {
    const reply = deferred<Response>();
    backend.onFunction('send-login-email-link', () => reply.promise);
    await renderScreen(EmailLoginScreen);
    const button = getButton(tr('auth.send_email_link'));
    await askFor('  first@example.invalid  ');
    await typeInto(getField(tr('auth.email_input_label')), 'second@example.invalid');
    expect(isDisabled(button)).toBe(true);
    await press(button);
    expect(backend.calls('send-login-email-link').map((call) => call.body)).toEqual([
      { email: 'first@example.invalid', app: 'driver' },
    ]);
    // The link may arrive before this reply: it is already expected.
    expect(await pendingLogin()).toMatchObject({ kind: 'email_link', expectedEmail: 'first@example.invalid' });
    expect(screenText()).not.toContain(tr('auth.email_link_sent_title'));

    reply.resolve(Response.json({ success: true }));
    await flush();
    expect(await pendingLogin()).toMatchObject({ kind: 'email_link', expectedEmail: 'first@example.invalid' });
    expect(screenText()).toContain('Si first@example.invalid está confirmado en tu cuenta');
    expect(screenText()).not.toContain('second@example.invalid');
  });

  it('uses the next address after a failed request', async () => {
    backend.onFunction('send-login-email-link', () => Response.json({}, { status: 500 }));
    await renderScreen(EmailLoginScreen);
    await askFor('first@example.invalid');
    expect(screenText()).toContain(tr('errors.generic'));

    backend.onFunction('send-login-email-link', () => Response.json({ success: true }));
    await askFor('next@example.invalid');
    expect(screenText()).toContain('Si next@example.invalid está confirmado en tu cuenta');
    expect(screenText()).not.toContain('first@example.invalid');
    expect(await pendingLogin()).toMatchObject({ expectedEmail: 'next@example.invalid' });
  });

  it('keeps the conditional receipt when the marker cannot be stored', async () => {
    backend.onFunction('send-login-email-link', () => Response.json({ success: true }));
    await renderScreen(EmailLoginScreen);
    vi.spyOn(AsyncStorage, 'setItem').mockRejectedValueOnce(new Error('Storage unavailable'));
    await askFor('first@example.invalid');
    expect(await pendingLogin()).toBeNull();
    expect(screenText()).toContain('Si first@example.invalid está confirmado en tu cuenta');
  });

  it('a reply to a closed screen cannot replace a new receipt or its marker', async () => {
    const old = deferred<Response>();
    backend.onFunction('send-login-email-link', () => old.promise);
    const previous = await renderScreen(EmailLoginScreen);
    await askFor('first@example.invalid');
    await previous.unmount();

    backend.onFunction('send-login-email-link', () => Response.json({ success: true }));
    await renderScreen(EmailLoginScreen);
    expect(screenText()).not.toContain(tr('auth.email_link_sent_title'));
    await askFor('next@example.invalid');
    old.resolve(Response.json({ success: true }));
    await flush();
    expect(screenText()).toContain('Si next@example.invalid está confirmado en tu cuenta');
    expect(await pendingLogin()).toMatchObject({ expectedEmail: 'next@example.invalid' });
  });

  it('still expects the link when the driver left before the reply', async () => {
    const reply = deferred<Response>();
    backend.onFunction('send-login-email-link', () => reply.promise);
    const screen = await renderScreen(EmailLoginScreen);
    await askFor('ana@example.invalid');
    await screen.unmount();
    reply.resolve(Response.json({ success: true }));
    await flush();
    expect(await pendingLogin()).toMatchObject({ kind: 'email_link', expectedEmail: 'ana@example.invalid' });
  });

  it('a late reply does not replace the marker of a login that started after it', async () => {
    const reply = deferred<Response>();
    backend.onFunction('send-login-email-link', () => reply.promise);
    const screen = await renderScreen(EmailLoginScreen);
    await askFor('ana@example.invalid');
    await screen.unmount();
    await markLoginStarted('oauth', { attempt: 'google-1' });
    reply.resolve(Response.json({ success: true }));
    await flush();
    expect(await pendingLogin()).toMatchObject({ kind: 'oauth' });
  });

  it('ignores a stale error while the refocused screen awaits a new request', async () => {
    const old = deferred<Response>();
    const current = deferred<Response>();
    backend.onFunction('send-login-email-link', () => old.promise);
    await renderScreen(EmailLoginScreen);
    await askFor('first@example.invalid');
    await act(async () => { blurScreens(); });
    await act(async () => { refocusScreens(); });

    backend.onFunction('send-login-email-link', () => current.promise);
    const button = getButton(tr('auth.send_email_link'));
    await askFor('next@example.invalid');
    old.resolve(rateLimitedResponse(3600));
    await flush();
    expect(screenText()).not.toContain(tr('auth.email_link_rate_limited'));
    expect(isDisabled(button)).toBe(true);

    current.resolve(Response.json({ success: true }));
    await flush();
    expect(screenText()).toContain('Si next@example.invalid está confirmado en tu cuenta');
  });

  // The limit also counts the other phones on the same connection, so it does not say "you asked".
  it('after a 429 it says to wait, without blaming who reads it', async () => {
    backend.onFunction('send-login-email-link', () => rateLimitedResponse(3600));
    await renderScreen(EmailLoginScreen);
    await askFor('ana@example.test');
    expect(screenText()).toContain('Se pidieron varios enlaces seguidos. Espera una hora e intenta de nuevo.');
  });

  it('an address that is not one never reaches the server', async () => {
    await renderScreen(EmailLoginScreen);
    await askFor('ana@');
    expect(backend.calls('send-login-email-link')).toHaveLength(0);
    expect(screenText()).toContain(tr('auth.email_invalid'));
  });
});
