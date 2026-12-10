// The frequently asked questions of /support (TG-48), in Spanish.
//
// None is written for the web: each one is an approved text, copied word for
// word from the rider app's help screen (packages/i18n common.json,
// profile.faq_qN / faq_aN, shown by apps/client/app/profile/help.tsx) or taken
// from the home FAQ (HOME_FAQS). apps/web/src/__tests__/supportPage.test.tsx
// compares the page with those sources, so a change there fails the test until
// this list follows it.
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

import { HOME_FAQS, type HomeFaq } from './home-faq';

export type SupportFaq = HomeFaq;

function fromHome(question: string): SupportFaq {
  const faq = HOME_FAQS.find((f) => f.q === question);
  if (!faq) throw new Error(`support-faq: the home FAQ has no question "${question}"`);
  return faq;
}

export const SUPPORT_FAQS: SupportFaq[] = [
  // common.json profile.faq_q1 / faq_a1
  {
    q: '¿Cómo solicito un viaje?',
    a: 'Abre la app, ingresa tu destino, elige el servicio y confirma. Un conductor cercano te recogerá.',
  },
  // common.json profile.faq_q2 / faq_a2
  {
    q: '¿Cómo funciona el precio?',
    a: 'El precio se calcula según la distancia, el tiempo y el tipo de servicio. Verás una tarifa estimada antes de confirmar.',
  },
  // common.json profile.faq_q3 / faq_a3
  {
    q: '¿Cómo cancelo un viaje?',
    a: 'Puedes cancelar desde la pantalla del viaje. Mientras se busca conductor, y en los primeros minutos después de que acepta, cancelar no baja tu calificación. Después, la primera cancelación de cada 24 horas tampoco; las siguientes sí. Antes de confirmar, la app te dice si esta vez cuenta.',
  },
  fromHome('¿Cómo pago mi viaje?'),
  fromHome('¿Necesito tarjeta de crédito para viajar?'),
  // common.json profile.faq_q8 / faq_a8
  {
    q: '¿Cómo reporto un problema de seguridad?',
    a: 'Durante un viaje, toca Seguridad o el botón SOS. Si el viaje ya terminó, crea un ticket de soporte en esta pantalla y cuéntanos qué pasó.',
  },
  // common.json profile.faq_q9 / faq_a9
  {
    q: '¿Cómo agrego un código promocional?',
    a: 'Al solicitar un viaje verás la opción de ingresar un código promocional. El descuento se aplica automáticamente.',
  },
];
