// ============================================================
// TG-128, part 2: the legal texts that live in the repository say what the
// app does, with the wording Eduardo approved on 2026-12-18
// (docs/superpowers/plans/2026-12-18-tg128-legal-text-proposals.md) and the
// same sentences as migration 00788, which changes the CMS rows.
//
// /refunds, /delivery-policy and /aml are rendered on the server, as the
// browser receives them. The terms.* and privacy.* keys are the fallback that
// /terms and /privacy show when the CMS row is missing.
// ============================================================

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import React from 'react';
import { renderToString } from 'react-dom/server';
import es from '@tricigo/i18n/locales/es/web.json';
import en from '@tricigo/i18n/locales/en/web.json';
import pt from '@tricigo/i18n/locales/pt/web.json';
import RefundsPage from '../app/refunds/page';
import DeliveryPolicyPage from '../app/delivery-policy/page';
import AmlPage from '../app/aml/page';
import { HOME_FAQS } from '../lib/home-faq';

/** The visible text of a server-rendered page, tags removed and entities decoded. */
function pageText(Page: () => React.ReactElement): string {
  return renderToString(React.createElement(Page))
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const PAGES = { '/refunds': RefundsPage, '/delivery-policy': DeliveryPolicyPage, '/aml': AmlPage };
const LOCALES = { es, en, pt } as const;

type Section = Record<string, string>;
function legal(locale: keyof typeof LOCALES): { terms: Section; privacy: Section } {
  const file = LOCALES[locale] as unknown as { terms: Section; privacy: Section };
  return { terms: file.terms, privacy: file.privacy };
}

describe('legal pages in the repository (TG-128)', () => {
  it.each(Object.entries(PAGES))('%s has no em dash', (_path, Page) => {
    expect(pageText(Page)).not.toContain('—');
  });

  it('/refunds no longer mentions a cancellation fee and says cancelling never costs money', () => {
    const text = pageText(RefundsPage);
    expect(text).not.toMatch(/tarifa de\s+cancelación/);
    expect(text).toContain('cancelar nunca tiene costo en dinero');
    expect(text).toContain('la primera cancelación así en 24 horas no cuenta');
  });

  it('/refunds lists the two refund exceptions and the gift', () => {
    const text = pageText(RefundsPage);
    expect(text).toContain('Las excepciones son un cobro que no reconoces');
    expect(text).toContain('una disputa de viaje resuelta a tu favor, que se acredita en tu billetera');
    expect(text).toContain('Puedes enviarlos como regalo');
    expect(text).not.toMatch(/no (son )?transferibles/);
  });

  it('/delivery-policy promises the e-mail receipt only with a confirmed address', () => {
    const text = pageText(DeliveryPolicyPage);
    expect(text).not.toContain('recibirás un comprobante por correo electrónico');
    expect(text).not.toContain('por correo y en la app');
    expect(text).toContain('si confirmaste tu correo, te mandamos el comprobante');
    expect(text).toContain('en la app y, si confirmaste tu correo, por correo');
  });

  it('/delivery-policy describes the search as it works', () => {
    const text = pageText(DeliveryPolicyPage);
    expect(text).not.toContain('Si no hay conductores disponibles, la solicitud se cancela sin costo');
    expect(text).toContain('Mientras la app busca conductor, puedes cancelar sin costo');
    expect(text).toContain('salvo que nuestro equipo de soporte esté ayudándote con ese viaje');
  });

  it('the home FAQ no longer prices by demand', () => {
    const answer = HOME_FAQS.find((f) => f.q === '¿Cuánto cuesta un viaje?')?.a ?? '';
    expect(answer).not.toContain('demanda');
    expect(answer).toContain(
      'El monto depende de la distancia, el tipo de vehículo, la hora y, con mal tiempo, un recargo que ves antes de confirmar.',
    );
  });
});

describe('terms and privacy fallbacks (TG-128)', () => {
  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])('%s: no em dash', (locale) => {
    const { terms, privacy } = legal(locale);
    for (const [key, value] of [...Object.entries(terms), ...Object.entries(privacy)]) {
      expect({ key, dash: value.includes('—') }).toEqual({ key, dash: false });
    }
  });

  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])('%s: the terms are of 1 January 2027 and the privacy policy of 18 December 2026', (locale) => {
    const { terms, privacy } = legal(locale);
    expect(terms.last_updated).toMatch(/\b1\b.*2027/);
    expect(privacy.last_updated).toMatch(/\b18\b.*2026/);
    expect(terms.last_updated).not.toMatch(/30|May|mayo|maio/);
  });

  it('es: terms no longer price by demand, negotiate the fare or require a Cuban number', () => {
    const { terms } = legal('es');
    const all = Object.values(terms).join('\n');
    expect(all).not.toContain('tarifa dinámica');
    expect(all).not.toContain('acordada entre pasajero y conductor');
    expect(all).not.toContain('válido en Cuba');
    expect(terms.cancellations_text).toContain('cancelar nunca tiene costo en dinero');
  });

  it('es: privacy no longer keeps rides "un mínimo de 1 año" or names Stripe', () => {
    const { privacy } = legal('es');
    const all = Object.values(privacy).join('\n');
    expect(all).not.toContain('mínimo de 1 año');
    expect(all).not.toContain('Stripe');
    expect(privacy.retention_text).toContain(
      'borramos los documentos que subiste; si alguno quedara guardado por un error, escríbenos y lo borramos.',
    );
    expect(privacy.retention_text).toContain('A los 2 años, tus viajes salen de tu historial y les quitamos las direcciones y las notas; los registros de pagos y de la billetera los guardamos en nuestra contabilidad.');
    expect(privacy.processors_text).toContain('PostHog (analítica de producto, alojada en Estados Unidos)');
  });

  // Cross-review of PR #1640: delete-account removes the documents best effort, and
  // anonymize_old_rides unlinks the rides from the account (00792); it does not anonymize every column.
  it.each(Object.keys(LOCALES) as (keyof typeof LOCALES)[])(
    '%s: retention promises only what delete-account and anonymize_old_rides do',
    (locale) => {
      const text = legal(locale).privacy.retention_text;
      expect(text).not.toMatch(/se borran tus documentos|your documents are deleted|seus documentos são apagados/);
      expect(text).not.toMatch(/anonimizan|anonymized|anonimizadas/);
      // Round 2: payment_intent_id and the wallet ledger keep an old ride traceable to the payer,
      // so the policy cannot say the ride stops being linked to the account.
      expect(text).not.toMatch(/dejan de estar asociados|no longer linked|deixam de estar associadas/);
      expect(text).toMatch(/registros de pagos y de la billetera|records of payments and of the wallet|registros de pagamentos e da carteira/);
    },
  );

  it('pt: the retention sentence', () => {
    expect(legal('pt').privacy.retention_text).toBe(
      'Guardamos seus dados enquanto sua conta estiver ativa. Você pode excluir sua conta pelo app quando quiser: suas viagens ficam sem o seu nome e apagamos os documentos que você enviou; se algum ficar guardado por um erro, escreva para nós e nós o apagamos. Após 2 anos, suas viagens saem do seu histórico e removemos os endereços e as observações; os registros de pagamentos e da carteira ficam guardados na nossa contabilidade.',
    );
  });

  it('pt: the price of a scheduled ride', () => {
    expect(legal('pt').terms.rides_text).toContain(
      'Em uma viagem agendada, o preço que você vê é uma estimativa com a previsão do tempo: calculamos de novo quando começamos a procurar motorista e, se subir 10% ou mais, avisamos você, que pode cancelar de graça até a viagem começar.',
    );
  });

  it('en and pt: the same rules', () => {
    for (const locale of ['en', 'pt'] as const) {
      const { terms, privacy } = legal(locale);
      const all = [...Object.values(terms), ...Object.values(privacy)].join('\n');
      expect(all).not.toMatch(/surge pricing|tarifa dinâmica/);
      expect(all).not.toMatch(/agreed upon between passenger and driver|acordada entre passageiro e motorista/);
      expect(all).not.toMatch(/minimum of 1 year|mínimo de 1 ano/);
      expect(all).not.toMatch(/valid mobile phone number in Cuba|válido em Cuba/);
      expect(all).not.toContain('Stripe');
    }
  });

  // es and en say, word for word, the sentences 00788 writes into the CMS.
  it.each([
    ['es', 'terms', 'rides_text', 'Antes de confirmar ves el precio del viaje.'],
    ['es', 'terms', 'cancellations_text', 'puedes dejar de recibir ofertas por un tiempo.'],
    ['es', 'terms', 'eligibility_text', 'un número de teléfono móvil en el que recibas SMS'],
    ['es', 'terms', 'service_desc_text', 'Dónde hay servicio en cada momento depende de los conductores activos; la app te lo indica.'],
    ['es', 'privacy', 'data_location', 'En un envío entregado, quien tiene el enlace puede ver la foto de la entrega hasta 48 horas después.'],
    ['en', 'terms', 'rides_text', 'The price you see when you request is the price you pay'],
    ['es', 'terms', 'rides_text', 'En un viaje programado, el precio que ves es un estimado con el pronóstico del tiempo'],
    ['en', 'terms', 'rides_text', 'For a scheduled ride, the price you see is an estimate based on the weather forecast'],
    ['en', 'terms', 'cancellations_text', 'you may stop receiving offers for a while.'],
    ['en', 'privacy', 'retention_text', 'After 2 years, your rides leave your history and we remove their addresses and notes; we keep the records of payments and of the wallet in our accounting.'],
    ['en', 'privacy', 'retention_text', 'if one stays stored because of an error, write to us and we will delete it.'],
  ] as const)('%s %s.%s matches 00788', (locale, section, key, sentence) => {
    expect(legal(locale)[section][key]).toContain(sentence);
  });
});

// The whole key equals a sentence 00788 writes into the CMS (the new side of each swap), or 00874 after it
// (the date of the terms and the price of a scheduled ride, TG-90).
const LEGAL_MIGRATIONS = ['00788_legal_texts_tg128.sql', '00874_terms_scheduled_price.sql']
  .map((file) => readFileSync(resolve(__dirname, '../../../../supabase/migrations', file), 'utf8')).join('\n');
const CMS_SENTENCES = [...LEGAL_MIGRATIONS.matchAll(/\$t\$([^$]*)\$t\$\);/g)].map((m) => m[1]!.replace(/^- /, ''));

describe('es and en fallbacks equal the sentences of 00788 and 00874', () => {
  it.each([
    ['es', 'terms', 'last_updated'],
    ['es', 'terms', 'eligibility_text'],
    ['es', 'terms', 'rides_text'],
    ['es', 'terms', 'cancellations_text'],
    ['es', 'privacy', 'data_location'],
    ['es', 'privacy', 'retention_text'],
    ['en', 'terms', 'last_updated'],
    ['en', 'terms', 'eligibility_text'],
    ['en', 'terms', 'rides_text'],
    ['en', 'terms', 'cancellations_text'],
    ['en', 'privacy', 'data_location'],
    ['en', 'privacy', 'retention_text'],
  ] as const)('%s %s.%s', (locale, section, key) => {
    expect(CMS_SENTENCES.length).toBeGreaterThan(20);
    expect(CMS_SENTENCES).toContain(legal(locale)[section][key]);
  });
});
