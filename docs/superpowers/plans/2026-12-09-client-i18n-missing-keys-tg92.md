# Passenger app: every translation key in es, en and pt (TG-92)

**Why.** In the passenger app, text written as `t('key', { defaultValue: 'texto' })` shows the Spanish `defaultValue` in English and Portuguese when the key is in no locale file. QA saw it on 2026-12-06 in the simulator: the main screens were translated, the less frequent screens and toasts were not (corporate account, request errors, driver without GPS, SOS, chat safety menu, receipt and rating, support). TG-92 asks to move those keys to `es`, `en` and `pt`, turn the `${...}` templates in `defaultValue` into `{{value}}` interpolation, and add a test that fails when a key used in the app is missing in `en` or `pt`.

## What was measured (master `20c5ec8b`, 2026-12-09)

A scanner built on the TypeScript compiler reads `apps/client/app` and `apps/client/src` (tests left out) and resolves the namespace of each call the way i18next does:

- the `t` in scope: `const { t } = useTranslation('rider')`, aliases (`{ t: tc }`), one component per namespace inside the same file (`rides.tsx` has a `common` screen for the web and a `rider` one for the app);
- a `ns:` prefix in the key, or an `ns` option in the call, wins over the hook;
- `i18next.t` and `i18n.t` use the default namespace, `common`;
- a key called with `count` exists when its plural forms (`_one`, `_other`) do.

Result: **236 keys in 265 calls** are in no locale file. The ticket's list (265 keys, 299 calls, from 2026-12-06) differs because:

- it counted as missing 33 keys that resolve: plural keys (`home.drivers_evaluating`), keys with an explicit `ns` option (`errors.generic`), a key inside the arguments of another call (chat `a11y.message_from_other`), and the 21 calls of `rides.tsx`, which belong to the `rider` screen of the file, where they exist;
- it missed the `tr` alias of `SafetySheet.tsx` (4 keys), the `t` that `getRelativeDate` receives in `DriverProfileScreen.tsx` (3 keys: "Hace 2 sem" in English, the TG-7 audit comment), and keys that reach `t` from a constant: the 8 questions of `support.tsx` (`qKey`/`aKey`) and the 4 corporate account statuses (`src/utils/corporateStatus.ts`, `labelKey`).

It also found a bug the ticket did not list: the fleet screens of the passenger app translate with the `driver` namespace and pass that `t` to `pickFleetLicense` → `ensurePickerPermission`, whose keys are only in `common`. The photo permission alert of the fleet licence shows Spanish in English and Portuguese.

## What changes

1. **Locale files.** Every missing key goes into `es`, `en` and `pt`, in the namespace and path the code calls. The Spanish text is the current `defaultValue`. The entries are inserted into the existing sections without reformatting the files (they keep their blank lines between sections). Plural keys get `_one` and `_other` in the three languages.
2. **Templates in `defaultValue`.** The 27 calls whose `defaultValue` is a template with `${...}` lose it: the key is in the three locales and the test keeps it there. Four of them were the only text of a missing key (driver without GPS, "¿Tu conductor está aquí?", review count, SOS contacts notified), three are the relative dates of a review, and twenty were dead (their key already existed). The Spanish fallback `'Tu conductor'` passed as `driverName` becomes a key.
3. **One key, two texts.** Five keys were called with a different `defaultValue` in two places. They are split or unified:
   - `corporate.policies_section` and `corporate.reports_section`: the button label and its accessibility label get the visible text ("Editar políticas", "Reportes por empleado"), so the label read aloud contains what is on screen;
   - `payment.paid_corporate` stays "Cobrado a cuenta corporativa" on screen; the receipt's payment method uses a new `payment.corporate_account` ("Cuenta corporativa");
   - `ride.driver_no_gps_failed` stays "No se pudo confirmar"; the cancel path uses a new `ride.driver_no_gps_cancel_failed`;
   - `ride.report_driver` stays the visible "Reportar un problema"; the accessibility label uses a new `ride.report_driver_a11y`.
4. **`common:common.*`.** `common.json` has no `common` section: `cancel`, `retry` and `processing` already exist at its top level, so those calls use them. `load_error` and `no_name` are added at the top level.
5. **Helpers that receive `t`.** `ensurePickerPermission` and `getTransactionLabel` name their namespace with a `common:` prefix on each key, so the caller's `t` no longer decides it. That fixes the fleet licence alert; on that path the Spanish OK button reads "Aceptar" (`common:ok`), as on the other two callers, instead of the default "Entendido".
6. **The test** (`apps/client/src/__tests__/i18nKeys.test.ts`), with the scanner above. It fails when:
   - a static key used in the app is missing in `es`, `en` or `pt`;
   - a key called with `count` lacks a form for a plural category of the language (`_many` in es and pt) and has no bare key;
   - a key held in a `*Key` property of a constant (`qKey`, `labelKey`…) is missing;
   - a key has different `{{placeholders}}` in two languages, the call does not pass a value the text needs, or it passes one the text never shows (an amount that does not appear);
   - a `defaultValue` is a template with `${...}`;
   - the namespace of a `t` cannot be resolved (a parameter `t` in a file whose hooks disagree, a `*Key` constant in a file with no hook): the message says how to name it.
   It does not check keys built at runtime (`` t(`service_type.${slug}`) ``).
7. **Found in the reviews** (the read-only zone reviews, then the cross-review).
   - The driver app calls `profile.notif_permission_msg` from its own settings screen with its own text (without notifications it gets no ride offers). Adding the passenger text under that key would have replaced the driver message in the three languages, so the passenger call moved to `profile.notif_permission_msg_rider` and `profile.notif_permission_msg` stays out of the locale files: the driver shows the same text as on master. A scan of the driver, the web and `packages/ui` found no other call of a key this change adds with a different Spanish text.
   - On the review screen, `ride.discount_applied`, `corporate.budget_remaining` and `corporate.per_ride_cap` received the amount with a `defaultValue` that showed it, but the locale files hold the bare label (the receipt and the corporate account screen use it), so the amount never appeared. Those calls move to `ride.promo_discount_applied`, `corporate.budget_remaining_amount` and `corporate.per_ride_cap_amount`, and the test fails when a call passes a value its text never shows.
   - The usual fare range of a TriciCoin ride was a hardcoded Spanish string; it moves to `home.usual_fare_range_trc` with the same Spanish text. The web build of the home screen (`WebHomeScreen`) has more hardcoded Spanish, but no workflow exports the passenger app for the web (tricigo.com is `apps/web`), so it is left out.
   - Cross-review R1-01: with a count, i18next looks up the form of the plural category Intl.PluralRules gives the count, then the bare key, and never falls back to `_other`. Spanish and Portuguese have a `many` category (a million), so the 13 plural keys of the passenger app, which had only `_one` and `_other`, showed their name for a million in es and pt. They get a `_many` form (a copy of `_other`, in English too for `pnpm check:i18n`), and the test wants one form per category of each language, or the bare key.
8. **Docs.** CLAUDE.md ("Convención i18n para keys de a11y nuevos"): in the passenger app every key goes into the three locales and the test enforces it; the driver app and the web keep the old convention until they get the same test. The comment of `scripts/check-i18n-parity.mjs` points to the test.

## Out of scope

- **Driver app.** The same scanner finds 319 keys in 392 calls missing there, plus 106 calls through a `t` parameter. It is its own task, with the same test.
- `packages/ui` (fleet forms, headers), shared by both apps, and the web.
- Values of an enumeration without a key (`service_type.<slug>`, `dispute.reason_<reason>`): they are built at runtime.
- TG-112: `DriverProfileScreen` showing "Llamar" and "Chat" only during the ride. This task only translates them.

## Verification

- The test fails on master (red), passes with the change (green), and each guard is seen failing on a planted offender.
- `pnpm check:i18n`, the copy tests (`copyTuteo`, `copyAccents`), `pnpm --filter @tricigo/client test`, `check-types` and `lint`.
- A screen test renders `app/support.tsx` in English and Portuguese and finds no Spanish text.
- JavaScript only: it reaches phones with the next OTA of the passenger app.
