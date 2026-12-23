// ============================================================
// Profile pages of the web next to the app (TG-136).
//
// - /profile/safety: one list of contacts, the emergency ones marked, as the
//   database and the SOS have them; the menu no longer says "Seguridad" twice.
// - /profile/referral: who was invited (it repeated the rider's own code), and
//   that the code is also the one for gifts; in the language in use.
// - /profile/about: no invented version.
// ============================================================

import { act, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const USER = '11111111-1111-4111-8111-111111111111';
const FRIEND = '22222222-2222-4222-8222-222222222222';
const GONE = '33333333-3333-4333-8333-333333333333';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), redirect: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => '/profile',
  redirect: navigation.redirect,
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import ProfilePage from '@/app/profile/page';
import SafetyPage from '@/app/profile/safety/page';
import EmergencyContactPage from '@/app/profile/emergency-contact/page';
import ReferralPage from '@/app/profile/referral/page';
import AboutPage from '@/app/profile/about/page';

vi.setConfig({ testTimeout: 20_000 });

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  await backend.signIn({ id: USER, phone: '+5355512345' });
});

afterEach(async () => {
  await i18n.changeLanguage('es');
});

describe('web profile menu', () => {
  it('has no "Seguridad" item inside the "Seguridad" group', async () => {
    await renderScreen(ProfilePage);
    const links = await waitFor(() => {
      const found = Array.from(document.querySelectorAll('a')).map((a) => a.textContent);
      if (!found.length) throw new Error('loading');
      return found;
    });
    expect(links).toContain('Centro de seguridad');
    expect(links).not.toContain('Seguridad');
  });

  it('is in English when English is chosen, group titles included', async () => {
    await i18n.changeLanguage('en');
    await renderScreen(ProfilePage);
    await waitFor(() => expect(screenText()).toContain('Safety center'));
    expect(screenText()).toContain('Your devices');
    expect(screenText()).toContain('Account');
    expect(screenText()).not.toMatch(/Cuenta|Empresas|Tus dispositivos/);
  });
});

describe('web /profile/safety contacts', () => {
  const contact = (id: string, name: string, isEmergency: boolean) => ({
    id, user_id: USER, name, phone: '+5355500000', auto_share: true, is_emergency: isEmergency, relationship: null, created_at: '2026-12-01T00:00:00Z',
  });

  it('shows one list with the emergency contact marked', async () => {
    backend.onPath('/rest/v1/trusted_contacts', (req) => restRowsResponse(req, [contact('c1', 'Rosa', true), contact('c2', 'Pedro', false)]));
    await renderScreen(SafetyPage);
    await waitFor(() => expect(screenText()).toContain('Rosa'));
    const rows = Array.from(document.querySelectorAll('li')).map((li) => li.textContent ?? '');
    expect(rows.find((r) => r.includes('Rosa'))).toContain(tr('web.emergency'));
    expect(rows.find((r) => r.includes('Pedro'))).not.toContain(tr('web.emergency'));
    expect(screenText()).not.toContain('Contacto de emergencia');
    const manage = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === tr('web.manage_contacts'));
    expect(manage?.getAttribute('href')).toBe('/profile/trusted-contacts');
  });

  it('says the contacts did not load instead of inviting to add them, and retries', async () => {
    let down = true;
    backend.onPath('/rest/v1/trusted_contacts', (req) =>
      down ? json({ code: 'PGRST100', message: 'failed' }, { status: 400 }) : restRowsResponse(req, [contact('c1', 'Rosa', true)]));
    await renderScreen(SafetyPage);
    await waitFor(() => expect(screenText()).toContain(tr('web:account.contacts_load_error')));
    expect(screenText()).not.toContain(tr('web.trusted_contacts_hint'));

    down = false;
    await press(getButton(tr('retry')));
    await waitFor(() => expect(screenText()).toContain('Rosa'));
    expect(screenText()).not.toContain(tr('web:account.contacts_load_error'));
  });

  it('invites to add contacts when there are none', async () => {
    backend.onPath('/rest/v1/trusted_contacts', (req) => restRowsResponse(req, []));
    await renderScreen(SafetyPage);
    await waitFor(() => expect(screenText()).toContain(tr('web.trusted_contacts_hint')));
    const add = Array.from(document.querySelectorAll('a')).find((a) => a.textContent === tr('web.add_contact_button'));
    expect(add?.getAttribute('href')).toBe('/profile/trusted-contacts');
    expect(screenText()).not.toContain(tr('web:account.contacts_load_error'));
  });

  it('the old emergency contact page leads to that list', () => {
    EmergencyContactPage();
    expect(navigation.redirect).toHaveBeenCalledWith('/profile/trusted-contacts');
  });
});

describe('web /profile/referral', () => {
  const referral = (id: string, refereeId: string) => ({
    id, referrer_id: USER, referee_id: refereeId, code: 'MYCODE01', status: 'pending', bonus_amount: 500, created_at: '2026-12-01T15:00:00Z', rewarded_at: null,
  });

  beforeEach(() => {
    backend.onPath('/rest/v1/rpc/get_or_create_referral_code', () => json('MYCODE01'));
    backend.onPath('/rest/v1/rpc/get_public_display_names', () => json([{ user_id: FRIEND, full_name: 'Ana Pérez Gómez', avatar_url: null }]));
    backend.onPath('/rest/v1/referrals', (req) =>
      restRowsResponse(req, req.path.includes('referrer_id') ? [referral('r1', FRIEND), referral('r2', GONE)] : []),
    );
  });

  it('shows neither Apply nor an accepted invitation when status fails', async () => {
    backend.onPath('/rest/v1/referrals', req => req.path.includes('referee_id=')
      ? json({ message: 'Unavailable' }, { status: 503 }) : json([]));
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toContain('MYCODE01'));
    expect(document.querySelector('input')).toBeNull();
    expect(screenText()).not.toContain(tr('web.referral_already_applied'));

    // It says so where the form would be, and offers it once the answer is known (#2063, R6).
    expect(screenText()).toContain(tr('web:account.referral_applied_error'));
    await press(getButton(tr('retry')));
    await waitFor(() => expect(getButton(tr('retry'))).toBeDefined());
    // It asks again by itself when the connection comes back.
    backend.onPath('/rest/v1/referrals', () => json([]));
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(document.querySelector('input')).not.toBeNull());
    expect(screenText()).not.toContain(tr('web:account.referral_applied_error'));
  });

  it('keeps a successful application even if the next status read is empty', async () => {
    backend.onPath('/rest/v1/rpc/apply_referral_code', () => json('incoming'));
    backend.onPath('/rest/v1/referrals', req => restRowsResponse(req,
      req.path.includes('id=eq.incoming') ? [referral('incoming', USER)] : []));
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toContain('MYCODE01'));
    await typeInto(document.querySelector('input')!, 'TEST1234');
    await press(getButton(tr('web.referral_apply')));
    await waitFor(() => expect(screenText()).toContain(tr('web.referral_apply_success')));
    expect(document.querySelector('input')).toBeNull();
  });

  it('shows who was invited and that the code also receives gifts', async () => {
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toContain('Ana P.'));
    const rows = Array.from(document.querySelectorAll(`[aria-label="${tr('web.referral_history_title')}"] > li`)).map((li) => li.textContent ?? '');
    expect(rows).toHaveLength(2);
    expect(rows[1]).toContain(tr('web.referral_guest'));
    expect(rows.join()).not.toContain('MYCODE01');
    expect(screenText()).toContain(tr('web.referral_same_as_gift'));
  });

  it('is in Portuguese when Portuguese is chosen, a refused code included', async () => {
    backend.onPath('/rest/v1/rpc/apply_referral_code', () => json({ code: 'P0002', message: 'own code' }, { status: 400 }));
    await i18n.changeLanguage('pt');
    await renderScreen(ReferralPage);
    await waitFor(() => expect(screenText()).toContain('Programa de indicação'));
    expect(screenText()).not.toMatch(/Programa de referidos|Cómo funciona|Ambos/);
    const input = await waitFor(() => {
      const el = document.querySelector('input');
      if (!el) throw new Error('no input');
      return el;
    });
    await typeInto(input, 'MYCODE01');
    await press(getButton('Aplicar'));
    await waitFor(() => expect(screenText()).toContain('Você não pode usar o seu próprio código'));
  });
});

describe('web /profile/about', () => {
  it('says what TriciGo does and no invented version', async () => {
    await renderScreen(AboutPage);
    await waitFor(() => expect(screenText()).toContain(tr('profile.about_description', { ns: 'web' })));
    expect(screenText()).not.toMatch(/1\.0\.0|taxis/);
  });
});
