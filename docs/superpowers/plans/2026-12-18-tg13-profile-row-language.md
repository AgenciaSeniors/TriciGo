# TG-13 · Language information in the rider's settings row

## Scope and boundaries

The native rider settings screen passes the translated label, subtitle and
current language to ProfileRow. The button sets an explicit accessible name,
so it cannot rely on native concatenation of descendant text. The MenuRow
fix in #1684 does not apply to this component.

Keep all three existing strings separate. The name stays stable, the visible
value belongs in accessibilityValue.text and the explanatory subtitle belongs
in accessibilityHint. A custom right slot takes precedence even when it is
null. A non-pressable row must not acquire a button or an extra focus target.

Change only ProfileRow's native button metadata. Its direct dependencies
are React Native, Ionicons, Text and useTokens. The containing routes have
access and dispatch dependencies, including profile and notification writes.
Do not import these routes into the new test or change those flows. No changes
to icons, colors, account state, language persistence, layout or shared MenuRow.

## Sequence

1. Render the isolated row with the current translations in all three
   languages and inspect the props passed to React Native. Demonstrate
   the missing value and hint. Cover empty strings and replacement slots.
2. Pass through the visible strings only. Preserve the tap target and label.
3. Run the isolated test, existing language and profile cases, shared
   control tests, TypeScript, lint, locale and PR checks.
4. On a phone with TalkBack and separately one with VoiceOver, focus the
   language row with hints enabled. Confirm the displayed language is spoken
   once and the explanation is available. With hints disabled the current
   language should still be available. Open and dismiss without changing the
   setting. Compare with a switch row, where the switch is the focus target.

## TG-310 reproduction

Run from apps/client with installed workspace dependencies.

```sh
../../node_modules/.bin/vitest run --maxWorkers=2 profileRowAccessibility sharedControlsAccessibility settingsLanguage profileAppearancePersistence settings.screen profile.screen
```

On 0665fa4c the new test alone gave four failures and three passing controls.
The row supplied no native value for Español, English or Português. A button
with a subtitle and no value also lacked its hint. The replacement slots and
empty strings correctly produced no value. With the fix, all 68 cases in
the six suites passed. The native prop assertions are not speech output.
A phone check remains necessary. TG-179 concerns persistence and is separate.
