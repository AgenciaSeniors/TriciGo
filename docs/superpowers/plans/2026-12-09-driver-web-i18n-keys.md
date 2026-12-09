# Driver app and web: every translation key in es, en and pt (TG-92, part 2)

The passenger app got its test and its missing keys in the first part of TG-92 (`2026-12-09-client-i18n-missing-keys-tg92.md`). The driver app and the web had the same problem: keys written as `t('key', { defaultValue: 'texto' })` with no entry in `packages/i18n/src/locales/{es,en,pt}`, so English and Portuguese showed Spanish. It goes in the same branch and PR as part 1 (one review round, one CI, one merge).

## What was measured (branch `claude/tg92-client-i18n`, 2026-12-09)

With the scanner of part 1, moved to `@tricigo/screen-test/i18n-keys`:

| | Calls | Missing keys (calls) | Namespace not told | `${}` templates |
|---|---|---|---|---|
| Driver (`apps/driver`, `app/` + `src/`) | 1597 | 311 (384): 261 `driver`, 50 `common` | 42 | 36 |
| Web (`apps/web/src`) | 1394 | 455 (504): 337 `web`, 98 `common`, 20 `rider` | 0 | 18 |
| `packages/ui` | 141 | 0 | 0 | 0 |

Of the driver's keys, 290 have one Spanish default, 5 have two different ones, 15 are templates and 1 has its default per plural form (`defaultValue_one`/`_other`). Of the web's, 432 have one default, 2 have two, 13 are templates and 8 are `*Key` constants with no default.

## What changes

1. **Shared scanner.** `packages/screen-test/src/i18nKeys.ts` holds the scanner and the checks; each app has a short test (`apps/<app>/src/__tests__/i18nKeys.test.ts`) with its folders and its `KEY_MODULES`. The scanner's planted-offender tests move to `packages/screen-test/src/__tests__/i18nKeys.test.ts`. `defaultValue_one`/`_other` count as i18next options.
2. **Namespace of each call.** Helpers that receive the caller's `t` name the namespace on each key (`driver:nav.turn_left` in `getManeuverLabel`, `common:permissions.*` in the driver's `ensurePickerPermission`, `driver:delivery.*` in `offerPackageFacts`), as in part 1. Key constants in a file with two hooks get a prefix (`driver:profile.vehicle_photo_label`); modules with keys and no hook go to `KEY_MODULES` (`finishRidePhase.ts` → `driver`, `useEmailConfirmation.ts` → `common`).
3. **Templates.** A template on a key that already exists is dead and goes. One on a missing key becomes `{{value}}` text in the three locales, with the call passing the value; a template that chose the plural by hand (`viaje${n === 1 ? '' : 's'}`) becomes a plural key with `count`.
4. **One key, two texts.** Each key keeps one text: same meaning, one text (`"Ingresa el peso máximo de carga"`); different meaning or length, two keys.
5. **Locale files.** Every missing key goes into `es`, `en` and `pt` in the namespace and path the code calls; the Spanish is the current default. Plural keys get `_one`, `_many` and `_other` (English keeps `_many` for `pnpm check:i18n`).
6. **Shared files.** Before a key is added to `common.json` or `rider.json`, the other apps' calls of it are compared: a key the passenger app or the admin uses with another text gets its own key instead.
7. **Docs.** CLAUDE.md: the convention covers the three apps; the comment of `scripts/check-i18n-parity.mjs` and the "trivial labels only as defaultValue" exception go.

## Out of scope

- Hardcoded Spanish outside `t()` (labels of constants like `STATUS_LABELS` on the web's support page): the scanner does not see them.
- The admin panel (Spanish only).
- Keys built at runtime (`` t(`delivery.cat_${category}`) ``).

## Verification

- The driver and web tests fail on the branch before the keys (red) and pass after (green); the scanner tests and the passenger test keep passing.
- `pnpm check:i18n`, the copy tests (`copyTuteo`, `copyAccents`), the driver, web and passenger test suites, `check-types` and `lint`.
- JavaScript only: the driver app needs its own OTA; the web deploys on merge.
