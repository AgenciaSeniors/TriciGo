# TG-43 — rider preflight for the 20 retests

1. Map the cases in docs/qa/bugs-rondas.md to checks on the current master.
   Preserve the original bug statuses until device verification.
2. Exercise the rendered filters (R8-03), cancellation FAQs (R8-05) and default
   payment picker (R8-06) with the screen harness. Use simulated data only.
3. Challenge each check with the failure it should catch, then rerun against
   the unchanged application. Include a rejected write in the payment check.
4. Run the related client and utility suites and inspect the completion
   notification formatter separately. Keep actual pushes, native layout,
   accessibility announcements and device-specific timings on the device list.
