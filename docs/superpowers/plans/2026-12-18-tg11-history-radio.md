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
