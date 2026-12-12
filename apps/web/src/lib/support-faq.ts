// The frequently asked questions of /support (TG-48). The texts are the web i18n
// keys support.faq_q<n> / support.faq_a<n> (es, en, pt), rendered by SupportHelp.
//
// None is written for the web in Spanish: each one is an approved text, copied
// word for word from the rider app's help screen (packages/i18n common.json,
// profile.faq_qN / faq_aN, shown by apps/client/app/profile/help.tsx) or taken
// from the home FAQ (HOME_FAQS, Spanish only). In en and pt the five app
// questions are the app's own translations; the two from the home FAQ have no
// other translation, so theirs are written for this page.
// apps/web/src/__tests__/supportPage.test.tsx compares the page with those
// sources, so a change there fails the test until web.json follows it.
//
//   1-3 <- app q1, q2, q3
//   4-5 <- home FAQ "¿Cómo pago mi viaje?" and "¿Necesito tarjeta de crédito para viajar?"
//   6-7 <- app q8, q9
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

export const SUPPORT_FAQ_NUMBERS = [1, 2, 3, 4, 5, 6, 7] as const;
