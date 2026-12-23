// ============================================================
// No answer of Help or Support promises what nobody can keep (TG-18, TG-434,
// TG-439): how fast a driver appears, that somebody will call the driver for
// you, or that a position sent once is followed "in real time".
//
// It reads the texts in the three languages: the words that make a promise, and
// the facts each answer has to state.
// ============================================================

import { afterEach, expect, it } from 'vitest';
import { i18n } from '@tricigo/i18n';

const LANGUAGES = ['es', 'en', 'pt'] as const;

const ANSWERS = [
  'common:profile.faq_a1', 'common:profile.faq_a2', 'common:profile.faq_a3',
  'web:help.q2_answer', 'web:help.promo_answer', 'web:help.q4_answer', 'web:help.q5_answer', 'web:help.q6_answer', 'web:help.q7_answer',
  'web:support.faq_a1', 'web:support.faq_a2', 'web:support.faq_a3', 'web:support.faq_a4', 'web:support.faq_a5', 'web:support.faq_a6',
  'web:help.lead', 'web:help.no_results_hint', 'web:help.contact_ticket_desc', 'web:support.subtitle', 'web:support.contact_intro',
];

const PROMISES = [
  // How long until somebody does something. "Cada 24 horas" is a rule, not a promise.
  /\b(?:en|in|within|em)\s+(?:(?:menos de|less than|under|unos|about|cerca de)\s+)?\d+/i,
  // Whole words: «a espera tem alguns minutos grátis» is a rule of the price.
  /\ben (?:unos |pocos )?minutos|\b(?:with)?in (?:a few )?minutes|\bem (?:alguns |poucos )?minutos/i,
  /de inmediato|al instante|enseguida|immediately|instantly|right away|imediatamente|na hora/i,
  // A position sent once.
  /tiempo real|real[- ]time|tempo real/i,
  // What somebody else will do.
  /te pondremos|te conectaremos|te devolver|we(?:'|’)ll (?:connect|return|find)|we will|vamos (?:conectar|devolver)/i,
  /siempre|always|sempre|garantiza|guarantee|garanti/i,
];

const text = (language: string, key: string) => {
  const [ns, path] = key.split(':') as [string, string];
  const value = i18n.getResource(language, ns, path) as string | undefined;
  if (!value) throw new Error(`${language} has no ${key}`);
  return value;
};

afterEach(async () => { await i18n.changeLanguage('es'); });

it.each(LANGUAGES)('no answer makes a promise in %s', (language) => {
  const found = ANSWERS.flatMap((key) => PROMISES.filter((promise) => promise.test(text(language, key))).map((promise) => `${key}: ${promise} in "${text(language, key)}"`));
  expect(found).toEqual([]);
});

it.each(LANGUAGES)('says what each answer needs in %s', (language) => {
  // Paying by card is refused from Cuba (451 region_unsupported, 00736).
  expect(text(language, 'web:help.q2_answer')).toMatch(/fuera de Cuba|outside Cuba|fora de Cuba/);
  expect(text(language, 'web:help.q2_answer')).toContain('tricigo.com/recargar');
  // Not money, and no cash out.
  expect(text(language, 'web:help.q4_answer')).toMatch(/no es dinero|not money|não é dinheiro/i);
  // The number the button calls, and a position that may be missing.
  expect(text(language, 'web:help.q7_answer')).toContain('106');
  expect(text(language, 'web:help.q7_answer')).toMatch(/si el teléfono la tiene|if your phone has it|se o telefone a tiver/);
  // Where the lost-item report of a ride may not be offered (TG-439).
  expect(text(language, 'web:help.q6_answer')).toMatch(/Soporte → Nuevo ticket|Support → New ticket|Suporte → Novo chamado/);
});
