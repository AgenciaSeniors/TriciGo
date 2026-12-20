# TG-12 · Driver daily goal input

The daily goal is a whole CUP preference stored on the device. The card
reads current earnings as a prop and never changes the underlying amount.
Keep the existing bounds of 1 through 999999 and the existing storage key.

1. Exercise the actual card with simulated local storage. Try negative,
   fractional and mixed input, an empty value, zero and an excessive goal.
   Inspect the editor and the previously saved goal before correcting it.
   Check both boundaries and cancellation with Spanish, English and
   Portuguese labels.
2. If invalid input changes storage or dismisses the editor, reject it
   before saving. Keep the original text editable, explain the valid range
   and clear the error on correction or cancellation.
3. Recheck related earnings screens, locale parity, types, lint and PR gate.
   Compare overlapping locale and QA entries against open branches.

The earnings route and useEarningsData import sensitive services. This
change is confined to the card's local preference and its own error text.
Do not modify the route, hook, payments, payouts, trip data, quest rewards,
home, native dependencies or shared UI. No device or live account is used.

## TG-302 · Local results

On 2026-12-18 at 23:02 UTC, the original driver 1.8.1 component at
`08c1c3e0` silently stored 125 after a driver entered `12,5`. It also
stored 50 for `-50` and 13 for `1e3`. An empty value or an out-of-range
number dismissed the editor.

The fix trims surrounding whitespace and requires digits only within
the existing range. A rejected save preserves the draft, previous goal
and milestone history. Editing or canceling clears the error.

![Original and corrected storage and editor states](2026-12-18-tg12-daily-goal.png)

Eleven new cases failed before the change. The regression and related
earnings and translation tests passed, 33 cases in five files. The
diagnostic image compares ten inputs captured from the component with
simulated storage in Vitest and jsdom. Run from apps/driver:

```sh
../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 dailyGoalValidation.screen earnings.screen earningsTips.screen earningsMovements.screen i18nKeys.test
```

For Android and iOS follow-up, edit a saved goal, paste `12,5` and try to
save. Check the range message with enlarged text and a screen reader.
Cancel and verify the previous goal. Repeat with the keyboard submit
action where available. Correct the draft to 1 or 999999 and reopen
the editor. Device input and speech have not been verified.
