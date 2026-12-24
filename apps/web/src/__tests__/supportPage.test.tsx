// ============================================================
// /support with its help in the server's HTML (TG-48).
//
// Before, the page was 'use client' and waited for the session: the server
// sent "Cargando...", and without a session the page showed only "Inicia
// sesión para ver tus tickets". No H1, no questions, no way to write to
// support, so whoever could not sign in (a login code that never arrives)
// had nowhere to ask, and Google saw an almost empty page.
//
// Now the help is a Server Component: H1, how to reach support (WhatsApp and the
// e-mail) and the frequently asked questions: the approved ones,
// reused word for word from the rider app's help screen and the home FAQ, and
// then the ones the web's own Help had and /support did not (TG-18). The
// tickets stay a client component, shown when there is a session.
// ============================================================

import { act, type ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { i18n } from '@tricigo/i18n';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import styles from '../components/ui/ui.module.css';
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

/** The questions of the web's Help that go last, in the order of the page. */
function helpFaqs(lang: string): { q: string; a: string }[] {
  const t = i18n.getFixedT(lang, 'web');
  const help = (key: string) => ({ q: t(`help.${key}_question`), a: t(`help.${key}_answer`) });
  return [
    // The app's question, with an answer that holds for the web: when the code is typed.
    { q: t('common:profile.faq_q9'), a: t('help.promo_answer', { apply: t('rider:ride.apply_promo') }) },
    help('q6'),
    help('q7'),
    help('q5'),
    help('q4'),
    help('q2'),
  ];
}

// Left out: app q4, q5, q6, q7 and q10 name tabs, settings and screens that only
// the app has. There is no approved text for "no me llega el código por SMS".
const EXPECTED_FAQS = [
  appFaq(1),
  appFaq(2),
  appFaq(3),
  homeFaq('¿Cómo pago mi viaje?'),
  homeFaq('¿Necesito tarjeta de crédito para viajar?'),
  appFaq(8),
  ...helpFaqs('es'),
];

const SUPPORT_EMAIL = 'soporte@tricigo.com';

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

  // Its width, gutters and wrapping are the ones of every page of the account
  // (accountUi.test.tsx). Browser measurements are in docs/qa/tg17/account.
  it('draws the shared page, and each question is a heading that opens without JavaScript', () => {
    const root = serverDom();
    expect(root.querySelector('main')!.className).toBe(styles.page);
    const topics = root.querySelectorAll('main details');
    expect(topics).toHaveLength(EXPECTED_FAQS.length);
    for (const topic of topics) {
      expect(topic.id).not.toBe('');
      expect(topic.hasAttribute('open')).toBe(false);
      expect(topic.querySelector(':scope > summary > h3')).not.toBeNull();
      expect(topic.querySelector(':scope > p')).not.toBeNull();
    }
  });

  it('gives the contact once and before the questions, also without a session', () => {
    const root = serverDom();
    const contact = root.querySelector('#contacto')!;
    expect(contact.textContent).toContain('WhatsApp');
    expect(contact.textContent).toContain(SUPPORT_EMAIL);
    expect(contact.compareDocumentPosition(root.querySelector('details')!)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    // Nothing loose after the last question. A search without an answer leads to the contact (helpTopics.screen.test.tsx).
    const last = [...root.querySelectorAll('details')].at(-1)!;
    const after = [...root.querySelectorAll('a, button')].filter(
      (el) => !last.contains(el) && (last.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
    );
    expect(after).toEqual([]);
  });

  it('says how to write to support: WhatsApp, the e-mail and a link to /contact, and no phone line', () => {
    const root = serverDom();
    const hrefs = [...root.querySelectorAll('a')].map((a) => a.getAttribute('href'));
    expect(hrefs.some((h) => h?.startsWith(`mailto:${SUPPORT_EMAIL}`))).toBe(true);
    expect(hrefs.some((h) => h?.startsWith('https://wa.me/53'))).toBe(true);
    expect(hrefs.filter((h) => h?.startsWith('tel:'))).toEqual([]);
    expect(hrefs).toContain('/contact');
    expect(root.textContent).toContain(SUPPORT_EMAIL);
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

  // The sign-in card was wrong for who had a session and no connection to renew it (TG-17).
  it('when the session cannot be read: it says so and tries again, not a placeholder forever', async () => {
    vi.spyOn(backend.client.auth, 'getSession').mockRejectedValueOnce(new Error('storage unavailable'));
    await renderScreen(SupportPage);
    await waitFor(() => expect(document.querySelector('[role="alert"]')?.textContent).toContain('No pudimos cargar tus tickets'));
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
    expect(faqsIn(document.body)).toEqual(EXPECTED_FAQS);
    await press(getButton('Reintentar'));
    await waitFor(() => expect(screenText()).toContain('Inicia sesión para ver tus tickets'));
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
    expect(screenText()).toContain('Nuevo ticket');
    expect(screenText()).not.toContain('Inicia sesión para ver tus tickets');
  });
});

// The title, the contact labels and the questions follow the language the
// visitor chose (web i18n); only Spanish is the default of the server HTML.
// The app questions are the rider app's own en/pt help texts, with the web's names for the car
// services; the last six are the web's Help, and the two that come from the home FAQ (Spanish
// only there) are written here.
const TRANSLATED = {
  en: {
    title: 'Support',
    contact: 'Contact',
    emailLabel: 'Support email',
    contactLink: 'See the contact page',
    faqTitle: 'Frequently asked questions',
    home: [
      {
        q: 'How do I pay for my ride?',
        a: 'In cash, with TriciCoin balance or a mix of both. One TriciCoin equals one peso, so what you top up is what it is worth.',
      },
      {
        q: 'Do I need a credit card to ride?',
        a: 'No. You can pay for your rides in cash, no card needed. If you would rather pay without cash, you top up TriciCoin balance from the app (that top-up is made by card) and the ride is deducted automatically.',
      },
    ],
  },
  pt: {
    title: 'Suporte',
    contact: 'Contato',
    emailLabel: 'E-mail de suporte',
    contactLink: 'Ver a página de contato',
    faqTitle: 'Perguntas frequentes',
    home: [
      {
        q: 'Como pago minha viagem?',
        a: 'Em dinheiro, com saldo TriciCoin ou de forma mista. Um TriciCoin equivale a um peso, então o que você carrega é o que vale.',
      },
      {
        q: 'Preciso de cartão de crédito para viajar?',
        a: 'Não. Você pode pagar suas viagens em dinheiro, sem cartão. Se preferir pagar sem dinheiro, você carrega saldo TriciCoin pelo app (essa recarga é feita com cartão) e a viagem é descontada automaticamente.',
      },
    ],
  },
} as const;

function expectedFaqs(lang: 'en' | 'pt'): { q: string; a: string }[] {
  const t = i18n.getFixedT(lang, 'common');
  const app = (n: number) => ({ q: t(`profile.faq_q${n}`), a: t(`profile.faq_a${n}`) });
  // The price answer names the two car services as /book does, which is not always the app's name.
  const ride = i18n.getFixedT(lang, 'rider');
  const web = i18n.getFixedT(lang, 'web');
  const price = { q: app(2).q, a: app(2).a
    .replace(ride('service_type.auto_standard'), web('book.service_auto'))
    .replace(ride('service_type.auto_confort'), web('book.service_confort')) };
  const [pay, card] = TRANSLATED[lang].home;
  return [app(1), price, app(3), pay, card, app(8), ...helpFaqs(lang)];
}

describe.each(['en', 'pt'] as const)('/support in %s', (lang) => {
  const words = TRANSLATED[lang];

  beforeEach(async () => {
    await i18n.changeLanguage(lang);
  });

  // The web hydrates in Spanish and applies the saved language after that (hydrationLanguage.test.tsx).
  it('the server HTML is in Spanish, like the rest of the web', () => {
    const root = serverDom();
    expect(root.querySelector('h1')?.textContent).toBe('Soporte');
    expect(faqsIn(root)).toEqual(EXPECTED_FAQS);
  });

  /** The page in the browser, in the language of the visitor. */
  async function browserPage(): Promise<HTMLElement> {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    await renderScreen(SupportPage);
    await waitFor(() => expect(document.querySelector('h1')?.textContent).toBe(words.title));
    return document.body;
  }

  it('translates the title and the contact labels in the browser', async () => {
    const root = await browserPage();
    const text = root.textContent ?? '';
    for (const word of [words.contact, words.emailLabel, 'WhatsApp', words.contactLink, words.faqTitle]) {
      expect(text).toContain(word);
    }
    expect(text).not.toContain('Correo de soporte');
    expect(text).not.toContain('Ver la página de contacto');
    // The e-mail is the same in every language.
    expect(text).toContain(SUPPORT_EMAIL);
  });

  it('translates the questions and their answers, in order', async () => {
    const faqs = faqsIn(await browserPage());
    expect(faqs).toEqual(expectedFaqs(lang));
    expect(JSON.stringify(faqs)).not.toContain('¿');
  });
});

describe('/support when the visitor switches language in the browser', () => {
  it('follows the language chosen after the first render', async () => {
    const backend = installFakeSupabase();
    backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
    await renderScreen(SupportPage);
    expect(document.querySelector('h1')?.textContent).toBe('Soporte');
    await act(async () => {
      await i18n.changeLanguage('en');
    });
    expect(document.querySelector('h1')?.textContent).toBe('Support');
    expect(faqsIn(document.body)).toEqual(expectedFaqs('en'));
  });
});
