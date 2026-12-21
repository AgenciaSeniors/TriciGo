# TG-17 · About and help in the passenger profile

## Scope

Migrate the presentation of the two informational screens in the web
profile. This is a local web change independent of the workspace preset,
ProfileGuard, authentication, notifications, history and booking plans.
Preserve the session read and signed-out branches verbatim. Preserve the
operator information, mail destination, FAQ answers, search normalization
and ID relationships. No new claims about the service.

## Acceptance and sequence

1. Render both screens with synthetic sessions in Spanish, English and
   Portuguese. Prove that loading lacks an announced status, the About mark
   is a letter and text, and the support headings are not peers. Record
   current email wrapping at 320px and 200% text.
2. Use the existing Wordmark and WebSkeleton. Introduce a single polite
   LoadingScreen, a PageHeader with a named Next back link, Card and a
   native Button for FAQ disclosures. Keep expanded state, focus and
   keyboard activation native. Do not turn a disclosure into a switch.
3. Use scoped cream and navy surfaces aligned to TG-7. Check both palettes
   against packages/theme, use the existing root theme and action colors,
   and keep the theme and build configuration unchanged. Use the existing
   translation for the Blog destination. Remove obsolete literal exceptions.
4. Test pending, signed-out and signed-in states, the first and last FAQ,
   empty results, reset, heading hierarchy, keyboard focus, mobile reflow
   and contact links. Inspect Chrome with synthetic responses, no live
   accounts or outgoing mail. Compare system and saved themes and enlarged
   text. Verify the production dependency graph in CI.

## Verification commands for the reviewer

From apps/web run the following with the existing workspace dependencies.

```sh
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 profileInfo helpFaq profileParity untranslatedText wordmark
../../node_modules/.bin/tsc --noEmit --incremental false
```

Check the diff classifier, translation parity and PR template from the
repository root. No service, mobile, migration or deployment changes.

## Result

Twelve red checks for absent status or heading structure, two existing
signed-out controls passing. All 90 focused tests passed after the change,
including the palette check, keys and untranslated text. Web types, changed
file lint and translation parity passed. See the [browser matrix and
screenshots](../../qa/tg17/profile-info/README.md).

The CSS module follows the current root color scheme. Its temporary local
pairs are compared to the shared Cuban palette in a test until the protected
Tailwind plan connects the preset. Browsers without light-dark support
keep the current semantic page and card colors.
