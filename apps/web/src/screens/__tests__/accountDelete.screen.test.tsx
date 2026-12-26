// ============================================================
// /account/delete says what happens to the phone number (TG-92).
//
// The page said the same number could not sign in again. It can: deleting the
// account frees the number, and signing up with it starts a new account
// (verify-otp/index.test.ts proves that half). Google Play links this page.
//
// It cannot open Apple's sheet, so an account that signs in with Apple is told
// to remove TriciGo from its Apple Account, before deleting: the page goes to
// the home when it is done.
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { flush, getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import AccountDeletePage from '@/app/account/delete/page';
import '@/lib/chatOutbox';

const auth = vi.hoisted(() => ({ isAuthenticated: false, isLoading: false }));
vi.mock('@/app/providers', () => ({ useAuth: () => auth }));
beforeEach(() => {
  auth.isAuthenticated = false;
});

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

describe('the account deletion page and Apple', () => {
  async function openSignedIn(providers: string[]) {
    auth.isAuthenticated = true;
    await i18n.changeLanguage('es');
    const backend = installFakeSupabase();
    backend.onPath('/auth/v1/', () => json({}));
    await backend.signIn({ id: '11111111-1111-4111-8111-111111111111', providers });
    await renderScreen(AccountDeletePage);
  }

  it('tells an account that signs in with Apple what is left to do, with the link', async () => {
    await openSignedIn(['phone', 'apple']);
    await waitFor(() => expect(screenText()).toContain(tr('account_delete.apple_body', { ns: 'web' })), 3000);
    const link = document.querySelector<HTMLAnchorElement>('a[href="https://support.apple.com/102571"]');
    expect(link?.textContent).toBe(tr('account_delete.apple_link', { ns: 'web' }));
  });

  it('says nothing about Apple to the others', async () => {
    await openSignedIn(['phone', 'google']);
    await flush();
    expect(screenText()).toContain(tr('account_delete.now_title', { ns: 'web' }));
    expect(screenText()).not.toContain('Apple');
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

// Codex, chat-queue-everywhere-v4 (B1): the account was deleted and its messages stayed in the browser.
it.each([
  { reads: 'fail for a moment', ms: 100, deleted: true },
  { reads: 'keep failing', ms: 60_000, deleted: false },
])('the reads of the session $reads: the messages go away only with the account', async ({ ms, deleted }) => {
  const ME = '11111111-1111-4111-8111-111111111471';
  const OTHER = '22222222-2222-4222-8222-222222222471';
  const waiting = (senderId: string) => ['tricigo_chat_outgoing_queue', senderId, 'ride-1', 'local-1'].join(':');
  localStorage.clear();
  for (const senderId of [ME, OTHER]) {
    localStorage.setItem(waiting(senderId), JSON.stringify({ localId: 'local-1', rideId: 'ride-1', senderId, body: 'Ya llego', queuedAt: 1 }));
  }
  auth.isAuthenticated = true;
  await i18n.changeLanguage('es');
  const backend = installFakeSupabase();
  backend.onPath('/auth/v1/', () => json({}));
  backend.onFunction('delete-account', () => json({ success: true }));
  await backend.signIn({ id: ME });
  // The page leaves for the home when it is done, and jsdom cannot.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await renderScreen(AccountDeletePage);
  await typeInto(document.querySelector<HTMLInputElement>('main input')!, 'ELIMINAR');
  backend.failSessionReads(ms);
  await press(getButton(tr('account_delete.now_cta', { ns: 'web' })));
  const kept = () => Object.keys(localStorage).filter((key) => key.startsWith('tricigo_chat_outgoing_queue:')).sort();
  if (deleted) await waitFor(() => expect(kept()).toEqual([waiting(OTHER)]), 5000);
  else await waitFor(() => expect(screenText()).toContain(tr('account_delete.delete_error', { ns: 'web' })), 5000);

  expect(backend.calls('delete-account')).toHaveLength(deleted ? 1 : 0);
  expect(kept()).toEqual((deleted ? [OTHER] : [ME, OTHER]).map(waiting));
});
