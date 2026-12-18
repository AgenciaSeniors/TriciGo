# TG-179 — Preserve the latest rider language choice

Status: pending independent access review. The settings page calls
`authService.updateProfile`. No runtime or service change is included.

1. Use the TG-13 language picker harness with a synthetic rider on the
   master application. Hold three successful responses while choosing
   English, Portuguese and Spanish. Deliver them in all six orders.
2. Repeat after closing and reopening Settings between selections. Check the
   visible label, device key, i18n language and current in-memory profile.
   Classify any divergence separately from actual server persistence.
3. Check whether an update to the same rider's display name survives a late
   language response. Record the failure boundary, proposed write ordering,
   review requirements, failure cases and device acceptance tests.
