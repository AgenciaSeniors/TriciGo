// ============================================================
// /account/delete says what happens to the phone number (TG-92).
//
// The page said the same number could not sign in again. It can: deleting the
// account frees the number, and signing up with it starts a new account
// (verify-otp/index.test.ts proves that half). Google Play links this page.
// ============================================================

import { describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import AccountDeletePage from '@/app/account/delete/page';

vi.mock('@/app/providers', () => ({ useAuth: () => ({ isAuthenticated: false, isLoading: false }) }));

describe.each([
  { lng: 'es', text: 'Si vuelves a registrarte con el mismo número, empiezas con una cuenta nueva.', old: 'no puedes volver a iniciar sesión' },
  { lng: 'en', text: 'If you sign up again with the same number, you start with a new account.', old: "can't sign in again" },
  { lng: 'pt', text: 'Se você se cadastrar de novo com o mesmo número, começa com uma conta nova.', old: 'não pode entrar novamente' },
])('the account deletion page in $lng', ({ lng, text, old }) => {
  it('says the number can be used for a new account', async () => {
    installFakeSupabase();
    await i18n.changeLanguage(lng);
    await renderScreen(AccountDeletePage);
    expect(screenText()).toContain(text);
    expect(screenText()).not.toContain(old);
  });
});
