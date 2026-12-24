'use client';

// ============================================================
// The questions of Help (/profile/help) and of Support (/support), in one
// place (TG-18, TG-48). Both pages show them with components/HelpTopics.
//
// Both open without a session. /support is the public one, in the server's HTML,
// and has every question: a shared link is tricigo.com/support#<id>.
//
// Where the texts come from:
// - common profile.faq_* are the approved texts of the rider app's help.
// - web support.faq_* are those same texts, word for word (the app's q1, q2,
//   q3 and q8; q2 with the web's names for the car services), plus two of the home FAQ (HOME_FAQS). supportPage.test.tsx
//   compares them with their sources, so a change there fails the test until
//   web.json follows it.
// - web help.* are written for the web, where the app's text does not hold.
//
// An answer says what happens, never how fast nor what somebody else will do:
// no driver "in minutes" (TG-434), no "we will connect you" (TG-439), and a
// position sent once is not "in real time". helpPromises.test.ts reads them.
//
// Left out on purpose: the app's q4, q5, q6, q7 and q10 name tabs and screens
// that only the app has, and there is no approved text yet for "no me llega el
// código por SMS".
// ============================================================

import { useTranslation } from '@tricigo/i18n/web';

export interface HelpTopic {
  /** The anchor of the question. People share it, so it never changes. */
  id: string;
  question: string;
  answer: string;
  /** The page the answer talks about, with a text the web already uses for it. */
  next?: { href: string; label: string };
}

/** The questions with one text for both pages. */
function useSharedTopics() {
  const { t } = useTranslation('web');
  return {
    // Not 'pagar', which is the shorter answer of /support: the shared link opened that one, and
    // it says nothing about recharging from outside Cuba.
    pago: {
      id: 'metodos-de-pago',
      question: t('help.q2_question'),
      answer: t('help.q2_answer'),
      next: { href: '/recargar', label: t('recharge.title') },
    },
    tricicoin: { id: 'tricicoin', question: t('help.q4_question'), answer: t('help.q4_answer') },
    codigo: {
      id: 'codigo-promocional',
      question: t('common:profile.faq_q9'),
      answer: t('help.promo_answer', { apply: t('rider:ride.apply_promo') }),
    },
    conductor: { id: 'conductor', question: t('help.q5_question'), answer: t('help.q5_answer') },
    objeto: {
      id: 'objeto-perdido',
      question: t('help.q6_question'),
      answer: t('help.q6_answer'),
      next: { href: '/rides', label: t('nav.rides') },
    },
    sos: {
      id: 'sos',
      question: t('help.q7_question'),
      answer: t('help.q7_answer'),
      next: { href: '/profile/trusted-contacts', label: t('profile.menu_trusted_contacts') },
    },
  } satisfies Record<string, HelpTopic>;
}

/** Profile → Ayuda. */
export function useProfileHelpTopics(): HelpTopic[] {
  const { t } = useTranslation('web');
  const shared = useSharedTopics();
  return [
    {
      id: 'pedir-viaje',
      question: t('help.q1_question'),
      answer: t('common:profile.faq_a1'),
      next: { href: '/book', label: t('nav.book_ride') },
    },
    // With the names that /book gives the car services, which in en and pt are not the app's (TG-36).
    { id: 'precio', question: t('support.faq_q2'), answer: t('support.faq_a2') },
    shared.pago,
    shared.tricicoin,
    shared.codigo,
    { id: 'cancelar', question: t('help.q3_question'), answer: t('common:profile.faq_a3') },
    shared.conductor,
    shared.objeto,
    shared.sos,
  ];
}

/** /support: the approved questions first, in their order, and then the rest of Help. */
export function useSupportTopics(): HelpTopic[] {
  const { t } = useTranslation('web');
  const shared = useSharedTopics();
  return [
    {
      id: 'pedir-viaje',
      question: t('support.faq_q1'),
      answer: t('support.faq_a1'),
      next: { href: '/book', label: t('nav.book_ride') },
    },
    { id: 'precio', question: t('support.faq_q2'), answer: t('support.faq_a2') },
    { id: 'cancelar', question: t('support.faq_q3'), answer: t('support.faq_a3') },
    { id: 'pagar', question: t('support.faq_q4'), answer: t('support.faq_a4') },
    {
      id: 'tarjeta',
      question: t('support.faq_q5'),
      answer: t('support.faq_a5'),
      next: { href: '/recargar', label: t('recharge.title') },
    },
    { id: 'seguridad', question: t('support.faq_q6'), answer: t('support.faq_a6') },
    shared.codigo,
    shared.objeto,
    shared.sos,
    shared.conductor,
    shared.tricicoin,
    shared.pago,
  ];
}
