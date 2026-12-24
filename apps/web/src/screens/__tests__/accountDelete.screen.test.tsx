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

// /refunds: TriciCoin is not refunded, "tampoco al cerrar tu cuenta". This page
// offered it to whoever asked in writing (Eduardo, 2026-12-23).
it.each([
  { lng: 'es', text: 'No se reembolsa: úsalo o regálalo antes de eliminar la cuenta.', old: /solicitud previa/ },
  { lng: 'en', text: 'It is not refunded: use it or gift it before you delete the account.', old: /unless|in writing/ },
  { lng: 'pt', text: 'Ele não é reembolsado: use-o ou envie-o de presente antes de excluir a conta.', old: /solicitação prévia/ },
])('promises no refund of the balance in $lng', async ({ lng, text, old }) => {
  installFakeSupabase();
  await i18n.changeLanguage(lng);
  await renderScreen(AccountDeletePage);
  expect(screenText()).toContain(text);
  expect(screenText()).not.toMatch(old);
});
