// ============================================================
// «Entrar con tu correo» (app/(auth)/email-login.tsx).
//
// The server answers the same with or without an account behind the address, so
// the screen may not promise the link: it says which addresses work (the one
// confirmed in the profile, or the one of the Google or Apple account the driver
// signs in with, TG-3) and what to do when nothing arrives.
// ============================================================

import { beforeEach, describe, expect, it } from 'vitest';
import { getButton, getField, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, rateLimitedResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import EmailLoginScreen from '../../../app/(auth)/email-login';

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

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
