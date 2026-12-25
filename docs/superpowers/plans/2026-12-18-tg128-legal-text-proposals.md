# TG-128: legal, help and blog texts, one rule per topic (proposals for Eduardo)

Status: **proposals only, nothing applied.** Legal wording is Eduardo's decision. No CMS row, migration
or production data was changed. The code part of TG-128 (layout of the legal pages, blog body, search,
call to action and share button) is in the same branch.

## Read this first

- **The finding IDs (D20, D21, D30, D31, D32, D36, D37, D40, D41, D46 to D52, D55, I13) are described
  only in the Jira audit of TG-128.** Their text is not in the repository, and this session had no Jira
  access. So this document is organised by topic: each topic quotes the current text, the facts in the
  code that contradict it, and a proposed replacement. The column "Findings" is left for Eduardo to fill
  in: please map each ID to its topic, or tell me which ID is not covered here and I will add it.
- **/terms and /privacy are read from `cms_content` in production, not from the repo.** What the repo has
  is (a) the text that migration `00275_sync_legal_cms_content.sql` wrote into the CMS on that date and
  (b) the i18n fallback in `packages/i18n/src/locales/es/web.json` (`terms.*`, `privacy.*`), shown only
  when the CMS row is missing. The live CMS text may have been edited in the admin since 00275, so every
  quote marked "CMS (00275)" **must be checked against the live `cms_content` row** (`slug = 'terms'` and
  `slug = 'privacy'`) before deciding.
- **Blog posts live in `blog_posts`**, also not in the repo. Any finding about a post's wording has to be
  read there.
- Proposed texts use tú, neutral Spanish, no em dash.

## Summary table

| # | Topic | Where the text is | Findings (to map) |
|---|---|---|---|
| 1 | Cancelling a ride: money or reputation | /refunds (repo), /terms (CMS + i18n) | |
| 2 | "Tarifa dinámica" by demand | /terms (CMS + i18n), home FAQ (repo) | |
| 3 | "La tarifa final es la acordada entre pasajero y conductor" | /terms (CMS + i18n) | |
| 4 | Phone number "válido en Cuba" | /terms (CMS + i18n) | |
| 5 | Payment processor and other providers | /privacy (CMS? + i18n) | |
| 6 | How long ride history is kept | /privacy (CMS? + i18n) | |
| 7 | Location "solo durante el uso activo" | /privacy (CMS? + i18n) | |
| 8 | Receipts "por correo" | /delivery-policy (repo) | |
| 9 | "Si no hay conductores, la solicitud se cancela sin costo" | /delivery-policy (repo) | |
| 10 | Governing law: Cuba or Romania | /terms (CMS 00275 then 00279; production to confirm) | |
| 11 | TriciCoin "no transferibles" vs «Regalo» | /terms (CMS 00275) vs /refunds, /aml (repo) | |
| 12 | TriciCoin "no reembolsables" vs card refunds | /refunds (repo) | |
| 13 | Coverage: "La Habana" vs national | /terms (CMS 00275) | |
| 14 | Dates and punctuation (em dashes) | /terms, /privacy, /refunds, /aml | |

---

## 1. Cancelling a ride: money or reputation

**Current text**

- `apps/web/src/app/refunds/page.tsx`, section "Cancelación de viajes":
  > Puedes cancelar tu viaje sin cargo siempre que lo hagas antes de que un conductor lo acepte. Si el
  > conductor ya fue asignado y está en camino hacia el punto de recogida, puede aplicar una tarifa de
  > cancelación. La app siempre muestra el monto de esa tarifa antes de que confirmes la cancelación, para
  > que decidas con la información completa.
- `packages/i18n/src/locales/es/web.json:648` (`terms.cancellations_text`), same idea in the CMS (00275):
  > Puedes cancelar un viaje antes de que el conductor llegue al punto de recogida. Cancelaciones
  > frecuentes o tardías pueden resultar en restricciones temporales de tu cuenta. Los conductores también
  > pueden cancelar viajes bajo circunstancias justificadas.

**Facts in the code**

- `supabase/migrations/00373_cancel_ride_reputation.sql`: `cancel_ride` no longer charges money. It returns
  `fee_cup = 0` and `penalty_amount = 0` (lines 171 and 174). A late cancellation (after the first 120 s
  with a driver, `free_cancel_window_s`) lowers the star rating of whoever cancels; the first one in 24 h
  is a grace.
- `supabase/migrations/00726_driver_cancellation_pause.sql` (TG-64): a driver who cancels loses offers for 15, 60 or 1440 minutes.
- The app shows "Tu calificación bajará ★X a ★Y", not an amount.
- /terms says you can cancel "antes de que el conductor llegue"; the code lets you cancel at any active
  state, with the reputation effect.

**Proposal** (one rule, the same in /refunds and /terms)

> Puedes cancelar un viaje en cualquier momento antes de que termine, y cancelar nunca tiene costo en
> dinero. Si cancelas después de los primeros 2 minutos con un conductor asignado, tu calificación puede
> bajar: la primera cancelación así en 24 horas no cuenta. Antes de confirmar, la app te muestra cómo
> queda tu calificación. Si eres conductor y cancelas un viaje aceptado sin un motivo justificado, puedes
> dejar de recibir ofertas por un tiempo; la app te lo dice antes de confirmar.

## 2. "Tarifa dinámica" by demand

**Current text**

- `web.json:636` (`terms.rides_text`) and CMS (00275, line 43): "…puede variar según la distancia real, el
  tiempo y las condiciones de demanda (tarifa dinámica)."
- `apps/web/src/lib/home-faq.ts:21`: "El monto depende de la distancia, el tipo de vehículo y la demanda."

**Facts in the code**

- Demand and zone surge were removed: `00375`/`00376` (`calculate_dynamic_surge`, `surge_zones` dropped).
  The only multiplier is weather (`get_weather_surge()`, rain, storm, extreme cold), global to the city.
- Fixed per-hour bands (`pricing_rules`, four bands a day) and airport minimums (`00725`) also change the
  price.

**Proposal**

> Antes de confirmar ves el precio del viaje. Depende de la distancia, el tiempo estimado, el tipo de
> vehículo y la hora del día. Con mal tiempo (lluvia fuerte, tormenta o frío extremo) puede llevar un
> recargo, y la app te lo muestra antes de pedir. Algunos lugares pueden tener una tarifa mínima; si es
> así, la app te la muestra antes de pedir.

(Before applying, the airport example was dropped: the airport minimum, migration 00725, is not live yet,
so the text must stay true before and after it.)

Home FAQ: "El monto depende de la distancia, el tipo de vehículo, la hora y, con mal tiempo, un recargo
que ves antes de confirmar."

## 3. "La tarifa final es la acordada entre pasajero y conductor"

**Current text**: `web.json:636` and CMS (00275): "La tarifa final es la acordada entre pasajero y
conductor."

**Facts in the code**

- `00299` (strict parity): the price shown when you ask is stored as the ride's estimate snapshot and is
  what `complete_ride_and_pay` charges. Neither party negotiates it.
- Added on top: waiting time after the free minutes (`_wait_charge_for`, `00660`), stops added during the
  ride (`00386`/`00633`), and, when enabled, "Sube tu oferta" (`00708`, off today).

**Proposal**

> El precio que ves al pedir es el que pagas. Solo se suma la espera, si el conductor espera más de los
> minutos gratis, y las paradas que agregues durante el viaje. TriciGo cobra una comisión al conductor por
> cada viaje completado.

## 4. Phone number "válido en Cuba"

**Current text**: `web.json:632` (`terms.eligibility_text`) and CMS (00275): "…poseer un número de
teléfono móvil válido en Cuba…".

**Facts in the code**

- Login accepts numbers from other countries (TG-130): `send-sms-otp` and the login screens of web, rider
  and driver apps; capped at 20 codes a day abroad.
- Sign-in with Google or Apple also exists, followed by phone verification.

**Proposal**

> Para usar TriciGo debes tener al menos 18 años, un número de teléfono móvil en el que recibas SMS y dar
> información verdadera al registrarte. Si eres conductor, además tienes que pasar la verificación de tus
> documentos y de tu vehículo.

## 5. Payment processor and other providers

**Current text**: `web.json:600` (`privacy.processors_text`), check the live CMS too:
> …Supabase (backend y base de datos), Stripe (procesamiento de pagos), Mapbox (servicios de mapas), Sentry
> (registro de errores) y PostHog (analítica, alojada en la región de la UE)…

**Facts in the code**

- Card payments go through NETOPIA (`supabase/functions/create-netopia-payment-intent`,
  `process-netopia-webhook`). Stripe is off since `00281_remove_stripe_promote_netopia.sql`
  (`stripe_enabled = false`).
- SMS: D7 and Digits Cloud (`supabase/functions/_shared/sms.ts`, `d7.ts`, `digits.ts`). E-mail: Resend
  (`send-email`). Push: Expo. Address search: Google Places and Mapbox
  (`search-places-google`).

**Proposal**

> Recurrimos a proveedores que tratan datos por cuenta de TriciGo, con instrucciones por contrato:
> Supabase (servidores y base de datos), NETOPIA Payments (pagos con tarjeta), Mapbox y Google (mapas y
> búsqueda de direcciones), D7 y Digits Cloud (envío de SMS), Resend (correo), Expo (notificaciones),
> Sentry (registro de errores) y PostHog (analítica, en la región de la UE, solo si la aceptas). Algunos
> implican transferencias internacionales de datos, siempre con las garantías que pide el RGPD.

(Eduardo: confirm the list against the contracts; Stripe can stay if the account is kept for the future.)

## 6. How long ride history is kept

**Current text**: `web.json:602` (`privacy.retention_text`): "El historial de viajes se conserva por un
período mínimo de 1 año por requisitos legales y de seguridad."

**Facts in the code**

- `00342_data_retention_policy.sql` and `00427`: `anonymize_old_rides()` anonymizes completed rides older
  than 730 days (2 years).
- Deleting an account (`prepare_account_deletion`, `00657`) moves the references to an anonymous user at
  once, and the driver's document files are deleted.
- GPS points of rides, OTP codes, rate limits and other logs have their own shorter limits (00576, 00636).

**Proposal**

> Guardamos tus datos mientras tu cuenta esté activa. Puedes eliminar tu cuenta desde la app cuando
> quieras: tus viajes quedan sin tu nombre y se borran tus documentos. Los viajes se anonimizan a los 2
> años.

## 7. Location "solo durante el uso activo"

**Current text**: `web.json:586` (`privacy.data_location`): "Ubicación en tiempo real (solo durante el
uso activo de la app para conectarte con conductores cercanos)".

**Facts in the code**

- Drivers online keep sending their position with the app in the background (foreground service,
  `useDriverLocation`, background task, the silent keepalive of `00694`).
- During a ride the trail is stored (`ride_location_events`). Whoever has the share link sees the ride
  live (route, driver, position) only **while the ride is active**.
- The link token stays valid until 48 h after the ride ends (CLAUDE.md, "Contactos de confianza"), but once the ride is
  `completed`, `canceled` or `disputed` the page `/track/share/[token]` shows only "the ride ended": no
  map, no route, no addresses, no driver (`apps/web/src/app/track/share/[token]/page.tsx`, the
  `ENDED_STATUSES` branch, TG-131; `trackShareEnded.screen.test.tsx`).
- The one exception: in a completed **delivery**, whoever has the link still sees the delivery photo while
  the token is valid (CLAUDE.md, "Viajes en la web", decision of 2026-12-10).
- The token's validity and what the page shows are two different things: the proposal must not promise
  the route after the ride.

**Proposal**

> Ubicación: como pasajero, mientras usas la app y durante tus viajes. Como conductor, mientras estés en
> línea, también con la app en segundo plano. El recorrido de cada viaje se guarda. Si compartes el
> viaje, tus contactos de confianza lo siguen en vivo solo mientras dura; cuando termina, el enlace ya no
> muestra el mapa ni el recorrido. En un envío entregado, quien tiene el enlace puede ver la foto de la
> entrega hasta 48 horas después.

## 8. Receipts "por correo"

**Current text**: `apps/web/src/app/delivery-policy/page.tsx:51` "recibirás un comprobante por correo
electrónico" and `:73` "recibirás el recibo con el desglose final por correo y en la app".

**Facts in the code**: `00635`: e-mails to an account go only to an address its owner proved (Google or
Apple, or the confirmation link). Most accounts that sign in by phone have no proven e-mail.

**Proposal**: "…Verás el saldo actualizado en la app y, si confirmaste tu correo, te mandamos el
comprobante." and "…recibirás el recibo con el desglose final en la app y, si confirmaste tu correo, por
correo."

## 9. "Si no hay conductores disponibles, la solicitud se cancela sin costo"

**Current text**: `delivery-policy/page.tsx`, section "Viajes (servicio bajo demanda)".

**Facts in the code**

- The search has no deadline on the server while the app is open (`retry_dispatch_expired_rides`, no
  cap). It ends when you cancel, or when the app stops checking for 10 minutes
  (`searching_abandon_seconds = 600`, `cleanup_orphan_searching_rides`).
- The 10 minutes do **not** apply while support is helping. `cleanup_orphan_searching_rides` skips a
  search when, within `support_help_keepalive_s` (1800 s):
  - the rider asked for help (00628);
  - the support person who owns the ride opened it (00738, `ride_assist.owner_opened_at`);
  - or support sent an offer that is still pending and valid (00738, `support_offer_ride` within
    `support_offer_ttl_s`).
- A search that ends without a driver **may** bring an apology coupon (00681,
  `grant_missed_ride_apologies`), but it is not guaranteed. The function only grants it when all of this
  holds; otherwise it records `not_eligible`, `no_phone`, `already_given` or `no_coupon`:
  - the ride waited at least `support_alert_after_s` and the rider is in the "Sin chofer" segment
    (`_missed_rider_summary`: a real, active account, not staff, that did not ride again);
  - the rider has a confirmed phone;
  - that phone, on this or another account, never got the coupon before (one per phone, forever);
  - there is an active apology coupon (`grant_only`), and `missed_ride_auto_apology_enabled` is on.

**Proposal**: "Mientras la app busca conductor, puedes cancelar sin costo. Si cierras la búsqueda o
pasan 10 minutos sin que la app la mire, se cancela sola, sin costo, salvo que nuestro equipo de soporte
esté ayudándote con ese viaje: entonces sigue abierta mientras te atendemos." No mention of the coupon
in the policy; if Eduardo wants one, it must say it depends: "Si la búsqueda termina sin conductor,
podemos darte un cupón de disculpa en tu próximo viaje, una sola vez por teléfono confirmado."

## 10. Governing law: Cuba or Romania

**Current text, by source**

- `00275` seeded the CMS `terms` body with: "Estos términos se rigen por las leyes de la República de
  Cuba. Cualquier disputa será resuelta en los tribunales competentes de La Habana, Cuba." (and the
  English equivalent).
- `00279_terms_governing_law.sql` then replaces exactly those two sentences, in `body_es` and `body_en`,
  with Romanian law: courts of Brașov, the consumer's right to sue at home, and mandatory rights of the
  country of residence kept. Applying 00279's `replace()` to the 00275 texts in memory: the old sentences
  match exactly in both languages (confirmed by the round-1 review), so **the result of the migrations is
  Romanian law in Spanish and English**.
- i18n fallback `terms.governing_law_text`: also Romanian law, courts of Brașov, consumer rights kept.
- `body_pt`: 00279 does not touch it. Whatever Portuguese text the CMS has keeps its own sentence.

**Facts**: the operator is MACH DIGITAL TECH S.R.L. (Romania) per /privacy, /aml and /cookies. The
migrations and the fallback agree. **What production `cms_content` holds today is not confirmed here**:
the CMS is edited from the panel, and an edit after 00279 (or a 00279 that ran when the sentence had
already changed, which makes `replace()` a silent no-op) could have left something else. This must be
checked against production (read-only) by someone with access, in Spanish, English and Portuguese.

**Proposal**: Romanian law (the 00279 wording) as the single rule in every language, decided by Eduardo
and his lawyer. If the production check finds Cuba anywhere, that row is the one to fix. No new text
proposed: this is a legal decision.

## 11. TriciCoin "no transferibles" vs «Regalo»

**Current text**: CMS (00275, line 49): "…no son transferibles a otros usuarios ni convertibles a
efectivo…".

**Facts**: gifts between users exist (`send_gift`, `00343`). /refunds, /aml and the i18n
`terms.tricicoin_nature_text` already say they can be sent as a gift and keep their closed-loop nature.

**Proposal**: use the i18n sentence in the CMS: "No son convertibles a efectivo. Puedes enviarlos como
regalo a otra persona registrada en TriciGo con la función «Regalo», y el saldo regalado sigue sirviendo
solo para pagar viajes."

## 12. TriciCoin "no reembolsables" vs card refunds

**Current text**: /refunds, "Créditos TriciCoin: no reembolsables": "…una vez adquiridos no se devuelven
al método de pago, ni en efectivo, ni al cierre de la cuenta."

**Facts**: a refund issued through NETOPIA is processed (`process_recharge_refund`, `00639`) and takes
the credits back from the wallet; a resolved dispute can credit the wallet (`process_dispute_refund`).
Deleting an account moves the balance to the platform (`00657`), which matches "ni al cierre de la
cuenta".

**Proposal** (adds the exceptions that exist, keeps the rule): "Los créditos TriciCoin no se
reembolsan: no los devolvemos al medio de pago ni en efectivo, tampoco al cerrar tu cuenta. Las
excepciones son un cobro que no reconoces y que resolvemos con el proveedor de pagos, y una disputa de
viaje resuelta a tu favor, que se acredita en tu billetera."

## 13. Coverage: "La Habana" vs national

**Current text**: CMS (00275, line 34): "…conductores independientes de triciclos, motos y autos en La
Habana, Cuba."

**Facts**: the product covers the 16 provinces (CLAUDE.md, `packages/utils/src/cuba-geo.ts`), and the
i18n fallback already says "en Cuba". /delivery-policy says "El servicio opera en Cuba".

**Proposal**: "…conductores independientes de triciclos, motos y autos en Cuba. Dónde hay servicio en
cada momento depende de los conductores activos; la app te lo indica."

## 14. Dates and punctuation

- Dates disagree: CMS (00275) terms "Última actualización: 11 de marzo de 2026"; i18n `terms.last_updated`
  and `privacy.last_updated` "30 de mayo de 2026"; the CMS row has its own `updated_at`. Proposal: show
  `cms_content.updated_at` on /terms and /privacy and drop the date from the body text, like the static
  pages do with `LEGAL_UPDATED` (`apps/web/src/lib/legalDates.ts`).
- Em dashes remain in /refunds ("—tanto los del pasajero como los del conductor—"), /aml ("—en
  particular, …"), /delivery-policy ("— normalmente en menos de un minuto") and the i18n terms. Changing
  them is punctuation only, but it is legal text, so it is left for Eduardo. Proposal for /refunds:
  "Los créditos TriciCoin, tanto los del pasajero como los del conductor, son un crédito prepago…".
- Quotes: the static legal pages now use «» everywhere (done in code, V27).

## What the code part already fixes

- F84, V11: /terms and /privacy read the CMS text into sections: titles in capitals, "## Título" and
  "1. Título" become real headings with anchors and a table of contents; "- " lines become lists;
  e-mails and web addresses become links. Not one word changes. /refunds, /delivery-policy, /aml and
  /cookies use the same layout (`apps/web/src/components/LegalPage.tsx`).
- F82: blog posts written as plain text show paragraphs and lists (the guide's four steps).
- F83: blog search ignores accents, searches the body, and an empty result offers "Ver todas las
  publicaciones".
- I15: every post ends with "Pedir un viaje", the store links and a "Compartir" button.
