# TG-377 | Reveal the start of a delivery field on Android

The focus handler in TG-84 reveals a field below the visible area, but
never moves the list back up. With the keyboard still open, a tap near
the first field's lower edge can leave its top hidden.

1. Use the rider screen test's synthetic list geometry. Change focus
   to a partly obscured delivery field at normal and short heights.
   Check the smallest upward movement, both exact boundaries, oversize
   fields and stale measurements after another focus or keyboard close.
2. Adjust only the Android typed-field hook. Keep the current offset
   when the field fits. Keep the top visible if the field cannot fit.
   Ignore outdated measurements without timers or extra layout passes.
   Preserve the existing bottom fade, modal exclusion and iOS behavior.
3. Run the screen and nearby keyboard suites, type checks, lint and
   language parity. No route, store, service or sheet changes.
4. On Android, repeat with a 360 × 800 and a short screen, using both
   keyboard types and rapid focus changes. Verify the first input and
   its cursor without submitting a delivery. Confirm the keyboard
   closing and the iOS system scroll behavior separately.
