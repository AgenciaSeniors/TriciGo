// ============================================================
// /support with its help in the server's HTML (TG-48).
//
// Before, the page was 'use client' and waited for the session: the server
// sent "Cargando...", and without a session the page showed only "Inicia
// sesión para ver tus tickets". No H1, no questions, no way to write to
// support, so whoever could not sign in (a login code that never arrives)
// had nowhere to ask, and Google saw an almost empty page.
//
// Now the help is a Server Component: H1, how to reach support (the e-mail and
// phone of /contact) and the frequently asked questions, reused word for word
// from the rider app's help screen and the home FAQ. The tickets stay a client
// component, shown when there is a session.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { i18n } from '@tricigo/i18n';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { HOME_FAQS } from '../lib/home-faq';

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import SupportPage from '../app/support/page';

/** The rider app's help screen (apps/client/app/profile/help.tsx), in Spanish. */
function appFaq(n: number): { q: string; a: string } {
  const t = i18n.getFixedT('es', 'common');
  return { q: t(`profile.faq_q${n}`), a: t(`profile.faq_a${n}`) };
}

function homeFaq(question: string): { q: string; a: string } {
  const faq = HOME_FAQS.find((f) => f.q === question);
  if (!faq) throw new Error(`no home FAQ "${question}"`);
  return faq;
}

// Left out: app q4 and q10 (they name app-only tabs and settings), q5 ("Perfil >
// Ayuda" does not exist on the web), q6 (lost_and_found_enabled is off in prod,
// so the "Objeto perdido" button is hidden) and q7 (the contact block covers it).
// There is no approved text for "no me llega el código por SMS".
const EXPECTED_FAQS = [
  appFaq(1),
  appFaq(2),
  appFaq(3),
  homeFaq('¿Cómo pago mi viaje?'),
  homeFaq('¿Necesito tarjeta de crédito para viajar?'),
  appFaq(8),
  appFaq(9),
];

const SUPPORT_EMAIL = 'soporte@tricigo.com';
const CONTACT_PHONE = '+5545998622511';

/** The server HTML, parsed, to read text without HTML escaping. */
function serverDom(): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = renderToString(<SupportPage />);
  return root;
}

function faqsIn(root: ParentNode): { q: string; a: string }[] {
  return [...root.querySelectorAll('details')].map((d) => ({
    q: d.querySelector('summary')?.textContent?.trim() ?? '',
    a: d.querySelector('p')?.textContent?.trim() ?? '',
  }));
}

beforeEach(async () => {
  await i18n.changeLanguage('es');
});

describe('/support renders its help on the server', () => {
  it('has one H1 about support', () => {
    const h1s = serverDom().querySelectorAll('h1');
    expect(h1s).toHaveLength(1);
    expect(h1s[0].textContent).toBe('Soporte');
  });

  it('lists the approved questions with their answers, in order', () => {
    expect(faqsIn(serverDom())).toEqual(EXPECTED_FAQS);
  });

  it('says how to write to support: the e-mail and phone of /contact, and a link to /contact', () => {
    const root = serverDom();
    const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs.some((h) => h?.startsWith(`mailto:${SUPPORT_EMAIL}`))).toBe(true);
    expect(hrefs).toContain(`tel:${CONTACT_PHONE}`);
    expect(hrefs).toContain('/contact');
    expect(root.textContent).toContain(SUPPORT_EMAIL);
    expect(root.textContent).toContain(CONTACT_PHONE);
  });

  it('is not a loading screen', () => {
    expect(serverDom().textContent).not.toContain('Cargando');
  });
});

describe('/support in the browser', () => {
  let backend: FakeSupabase;

  beforeEach(() => {
    backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  });

  it('without a session: the help, the contact and a way to sign in', async () => {
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain('Inicia sesión para ver tus tickets'));
    expect(faqsIn(document.body)).toEqual(EXPECTED_FAQS);
    expect(screenText()).toContain(SUPPORT_EMAIL);
    const login = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Iniciar sesión');
    expect(login?.getAttribute('href')).toBe('/login?return=/support');
  });

  it('when the session cannot be read: the sign-in card, not a placeholder forever', async () => {
    vi.spyOn(backend.client.auth, 'getSession').mockRejectedValueOnce(new Error('storage unavailable'));
    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain('Inicia sesión para ver tus tickets'));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(faqsIn(document.body)).toEqual(EXPECTED_FAQS);
  });

  it('with a session: the same help and the tickets of the account', async () => {
    const userId = '3b0c8f1e-0000-4000-8000-0000000000aa';
    await backend.signIn({ id: userId, phone: '+5355550199' });
    backend.onPath('/rest/v1/support_tickets', (req) =>
      restRowsResponse(req, [
        {
          id: 'ticket-1',
          user_id: userId,
          category: 'payment_issue',
          subject: 'No se acreditó mi recarga',
          description: 'Pagué con tarjeta y no veo el saldo.',
          status: 'open',
          created_at: '2026-12-01T15:00:00Z',
        },
      ]),
    );

    await renderScreen(SupportPage);
    await waitFor(() => expect(screenText()).toContain('No se acreditó mi recarga'));
    expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/support_tickets') && r.path.includes(userId))).toBe(true);
    expect(faqsIn(document.body)).toEqual(EXPECTED_FAQS);
    expect(screenText()).toContain('+ Nuevo ticket');
    expect(screenText()).not.toContain('Inicia sesión para ver tus tickets');
  });
});
