// The frequently asked questions of /support (TG-48).
//
// None is written for the web: each one is an approved text, the rider app's
// help screen (packages/i18n common.json, profile.faq_qN / faq_aN, shown by
// apps/client/app/profile/help.tsx) or the home FAQ (HOME_FAQS). Each holds its
// keys and its Spanish defaults: the page shows it in the web's language
// (SupportHelp), and the server renders it in Spanish. The keys of the app's
// questions are the app's own; the home FAQ's two have web:support.faq_* keys,
// whose Spanish is the home FAQ's word for word.
// apps/web/src/__tests__/supportPage.test.tsx compares the page with those
// sources, so a change there fails the test until this list follows it.
//
// Left out on purpose:
// - App q4 and q10: they send you to an app-only tab ("la pestaña TriciCoin")
//   and setting ("Perfil > Configuración"). The home FAQ's payment questions
//   take the place of q4.
// - App q5: it says "cuéntanos desde Perfil > Ayuda", and on the web that menu
//   item is called "Soporte".
// - App q6 (lost items): the "Objeto perdido" button only shows with the flag
//   lost_and_found_enabled, which is off in production.
// - App q7 (how to reach support): the contact block of the page says it.
// - "No me llega el código por SMS": there is no approved text for it yet.

import { HOME_FAQS } from './home-faq';

export interface SupportFaq {
  /** Key of the question, with its namespace. */
  qKey: string;
  /** Key of the answer, with its namespace. */
  aKey: string;
  /** The question in Spanish. */
  defaultQ: string;
  /** The answer in Spanish. */
  defaultA: string;
}

/** A question of the home FAQ, with its web keys; its Spanish is the home FAQ's. */
function fromHome(faq: { qKey: string; aKey: string; defaultQ: string }): SupportFaq {
  const home = HOME_FAQS.find((f) => f.q === faq.defaultQ);
  if (!home) throw new Error(`support-faq: the home FAQ has no question "${faq.defaultQ}"`);
  return { ...faq, defaultA: home.a };
}

export const SUPPORT_FAQS: SupportFaq[] = [
  {
    qKey: 'common:profile.faq_q1',
    aKey: 'common:profile.faq_a1',
    defaultQ: '¿Cómo solicito un viaje?',
    defaultA: 'Abre la app, ingresa tu destino, elige el servicio y confirma. Un conductor cercano te recogerá.',
  },
  {
    qKey: 'common:profile.faq_q2',
    aKey: 'common:profile.faq_a2',
    defaultQ: '¿Cómo funciona el precio?',
    defaultA: 'El precio se calcula según la distancia, el tiempo y el tipo de servicio. Verás una tarifa estimada antes de confirmar.',
  },
  {
    qKey: 'common:profile.faq_q3',
    aKey: 'common:profile.faq_a3',
    defaultQ: '¿Cómo cancelo un viaje?',
    defaultA: 'Puedes cancelar desde la pantalla del viaje. Mientras se busca conductor, y en los primeros minutos después de que acepta, cancelar no baja tu calificación. Después, la primera cancelación de cada 24 horas tampoco; las siguientes sí. Antes de confirmar, la app te dice si esta vez cuenta.',
  },
  fromHome({ qKey: 'web:support.faq_pay_q', aKey: 'web:support.faq_pay_a', defaultQ: '¿Cómo pago mi viaje?' }),
  fromHome({ qKey: 'web:support.faq_card_q', aKey: 'web:support.faq_card_a', defaultQ: '¿Necesito tarjeta de crédito para viajar?' }),
  {
    qKey: 'common:profile.faq_q8',
    aKey: 'common:profile.faq_a8',
    defaultQ: '¿Cómo reporto un problema de seguridad?',
    defaultA: 'Durante un viaje, toca Seguridad o el botón SOS. Si el viaje ya terminó, crea un ticket de soporte en esta pantalla y cuéntanos qué pasó.',
  },
  {
    qKey: 'common:profile.faq_q9',
    aKey: 'common:profile.faq_a9',
    defaultQ: '¿Cómo agrego un código promocional?',
    defaultA: 'Al solicitar un viaje verás la opción de ingresar un código promocional. El descuento se aplica automáticamente.',
  },
];
