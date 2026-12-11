# Text written straight into the screens: into the locale files (follow-up of TG-92)

TG-92 put every key that the passenger app, the driver app and the web call with `t()` in es, en and pt. Text written in the code outside `t()` was out of its scope, and its scanner does not see it: with the app in English or Portuguese it still shows in Spanish. Examples: the card payment screen (`NetopiaCheckout`, both apps), the passenger's search screen ("Buscando conductor", "Está tardando más de lo normal."), the cancel reasons of the driver, the web's ride detail and the "Compartir viaje" button of `track/[id]`.

## What was measured (`origin/master` at 4a89b95d, 2026-12-11)

A scan with the TypeScript compiler of JSX text and string literals with Spanish words, outside `t()`, `defaultValue`, logs, errors thrown, imports and types:

| | Findings | Notes |
|---|---|---|
| Passenger app (`apps/client`) | 192 | 90 in `app/(tabs)/index.tsx`, 19 in `NetopiaCheckout` |
| Driver app (`apps/driver`) | 94 | 19 in `NetopiaCheckout`, 9 cancel reasons |
| `packages/ui` | 33 | default labels of `SubmitPoiSheet`, `ErrorState`, `ErrorBoundary` |
| Web, pages of the app | 349 | ride detail, booking, tracking, wallet, driver portal, support, profile |
| Web, marketing, SEO and legal | 1099 | cities, provinces, airport, services, landing pages, cookies, refunds, AML |

Not every finding is text a person reads: some are search keywords, CSS values, sentinels the server reads, or defaults of a key that already exists. Each one is decided by reading it.

## Scope

**In:** what a person reads in the passenger app, the driver app, `packages/ui` and the web's pages for signed-in use (booking, rides, tracking, chat, support, wallet, profile, the corporate form, the driver portal, the sign-in pages, the error and not-found pages, header and footer).

**Out, to decide with Eduardo:** the web's marketing and SEO pages (`lib/cities-content.ts`, `coverage-content.ts`, `services-content.ts`, `airport-routes.ts`, `uber-cuba-content.ts`, `transporte/*`, `conductores`, `empresas`, `HomeClient`, `home-faq`, `blog`), the legal pages (`cookies`, `refunds`, `aml`, `delivery-policy`) and the page metadata of the `layout.tsx` files. They are written for Spanish searches and their translation is a product and legal decision, not a fix.

**Out:** the admin panel (Spanish only) and `resumen-diario/baja` (only the team receives that mail).

## What stays in Spanish, and why

The guard's allowlist names each one with its reason:

1. **Text the server reads.** `Cerca de <lugar>` and the coordinates are sentinels that `_ride_address_is_placeholder` (00546) replaces with the real corner; translated, the server would keep "Near Vedado" as the address.
2. **Text another person reads in Spanish.** The quick words of `AddressDetailsSheet` ("Portón", "Al lado de") go into the note the Cuban driver reads; the SOS descriptions and the ticket and report texts are read by the team.
3. **Search keywords** ("terminal de ómnibus", "cafetería"): they match Spanish place names, not the screen's language.
4. **Names**: languages in their own language ("Español"), places, people in a placeholder ("Juan Pérez"), brands.
5. **Demo and test labels** ("Vehículos de prueba", "MODO DEMO"): they never reach a phone of the stores.

## What changes

1. **Guard.** A scanner in `@tricigo/screen-test/untranslated-text` (`packages/screen-test/src/untranslatedText.ts`) reports, outside `t()`: JSX text with letters; string literals and templates in props a person reads (`placeholder`, `title`, `label`, `accessibilityLabel`, `aria-label`, `alt` and similar); the texts of `Alert.alert` and `Toast.show`; and any other string with Spanish letters (`¿¡ñ` or an accented vowel). Each app's test (`apps/<app>/src/__tests__/untranslatedText.test.ts`) passes its folders and its allowlist `{ text, reason }`; an entry that no longer matches anything fails, so the list does not grow stale. The scanner gets its own tests with planted offenders.
2. **Texts.** Each finding in scope becomes `t('key', { defaultValue: 'texto' })` with the key in es, en and pt, in the namespace of the file. A key that already exists with the same meaning is reused (`rider:service_type.*` for the service names, `common:cancel`, `common:retry`). A text with a value becomes `{{value}}`; a plural chosen by hand becomes a plural key with `count`.
3. **Default labels of `packages/ui`.** A component that receives its labels from the caller keeps receiving them; one that has Spanish defaults translates them itself with `useTranslation('common')`.
4. **Maps of labels** (`REASON_LABELS`, `STATUS_LABELS`, service names): the map holds keys (`labelKey`), as the TG-92 rule for constants asks, or the existing keyed call keeps the map as its default and the map goes in the allowlist.
5. **Docs.** CLAUDE.md, § "Claves i18n": the guard and its allowlist, and the line "No revisa … el texto en español escrito fuera de `t()`" goes.

## Defaults that differ from the Spanish of their key

Measured on `origin/master` (a0390555) while setting up the guard: 199 calls pass a plain `defaultValue` that is not the Spanish text of their key (76 passenger, 66 driver, 57 web). TG-92 compared the defaults of the keys it added; these keys existed before it. With the key in es the default never shows, so the screen shows the locale text, and in some places that text does not fit:

- `common:errors.generic` used as a title with the default "Error" shows "Algo salió mal. Inténtalo de nuevo." as the title;
- `common:block.this_user` is used inside a sentence with the default "este usuario" and shows "Usuario";
- `common:profile.about_description` in the driver app has a default about the "Tríplice Fronteira", which shows nowhere but misleads whoever reads the code.

Each one is read in its place: a stale default takes the Spanish of its key; a call that needs another text gets a key of its own (the TG-92 rule "two texts are two keys"). Then `checkDefaults` (`@tricigo/screen-test/i18n-keys`) runs in each app's `i18nKeys.test.ts`, so a default and its Spanish cannot drift apart again. These calls are in the same files as the texts above, so they go in this branch: a separate PR would conflict with it.

## Order

1. Scanner and its tests; the three app tests, red with today's code.
2. `packages/ui`, then the passenger app, the driver app and the web, each one green before the next.
3. Locale files: es (the current text), en and pt, read in full, with the TG-92 vocabulary (`localeVocabulary.test.ts`).
4. `pnpm check:i18n`, `check-types`, `lint`, the suites of the three apps, `utils` and `screen-test`.
5. Screen tests for the screens with the most text and no test today: `NetopiaCheckout` (both apps) and the passenger's search state, rendered in en and pt.
6. `pnpm review:areas`, the reviewer agents of the areas it lists, and the cross-review (`cross-review-tricigo`).

## Verification

- The three guard tests fail on `master` and pass on the branch.
- With the app in English and in Portuguese, the screens of step 5 show no Spanish word.
- No text that the server reads changes: the tests of `pointAddressText` and of the ride creation keep passing.
- JavaScript only. The web gets it with the merge; the apps with 2.0.0 (TG-1: no OTA before).
