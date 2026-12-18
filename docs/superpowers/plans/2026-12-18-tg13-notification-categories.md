# TG-13 — Rider notification categories

Exercise the existing Settings screen with simulated permissions, storage
and HTTP. Do not send notifications, register devices or modify the application.

1. Reuse the existing labeled switches and fake account. For each rider
   category, check that toggling one changes the matching device key and
   sends only the corresponding preference and timestamp to the correct row.
2. Delay the initial account read to verify that local values appear first.
   Check both a later successful sync and a late response after a tap.
3. Simulate a rejected write and check the switch and the stored value
   together. Keep a second category as a control.
4. Use a disposable regression copy and the unchanged app to establish
   sensitivity. Run the full suite, types, lint and locale checks.
   Real delivery and device settings remain outside the screen harness.
