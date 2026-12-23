# TG-11 · Expose the checked option in history filters

1. Render the shared `HistoryFilters` using controlled synthetic inputs in
   the existing driver screen harness. Check the default radio and the
   previously selected radio after a status change. Reopen service and
   payment options, clear them and verify the checked state follows the
   visible choices. Expect a missing checked state before the fix.
2. Derive the accessibility state from the same `active` value as the
   styling. Preserve existing labels, roles, callbacks and service lists.
   Do not change the rider or driver history queries.
3. Run the new tests, the rider filter and driver trip page suites, type
   checks, lint and translation parity. Record simulated checks separately
   from TalkBack and VoiceOver testing, which still needs physical devices.

## TG-301 · Results

The status, service and payment options all use the same radio component.
React Native's `Pressable` maps `aria-checked` to the native checked state.
The Android accessibility delegate sets both checkable and checked from
that boolean. The previous selected state only set the separate selected
property. The checked state is now explicit even for inactive options.

At 1f02fec4, adding the new test alone produced four failures. The first
three radios exposed `[null, null, null]` instead of
`["true", "false", "false"]`. A selected service still returned `null`
after reopening. With the fix, both checks passed in each theme.

Run the following in the driver and rider workspaces respectively.

```sh
pnpm --filter @tricigo/driver exec vitest run --maxWorkers=1 historyFilterState.screen driverTripPages.screen tripsCardGrouping.screen
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 rideHistoryFilters.screen rideHistoryPages.screen
```

The driver suite passed 30 checks and the rider suite passed 7.
TypeScript passed for UI and driver. Focused ESLint and i18n parity passed.
The new tests render the shared component with synthetic choices. The
existing history screens run against simulated services.

### Device follow-up

With TalkBack or VoiceOver, open the history filters in each app. Check
that only All starts checked. Choose Canceled and verify the change.
Select a service and a payment method. Reopen each list to check its
current option, tap the same service to clear it, and verify payment is
still checked. Clear filters and confirm All is checked again. Listen for
duplicate announcements. This device pass remains open.
