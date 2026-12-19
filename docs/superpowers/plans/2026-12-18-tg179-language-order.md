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

## Observations

At `97b084b7`, `apps/client/app/profile/settings.tsx` applies the language
immediately and saves the local choice. Each request sends a single field.
The service returns a full user object. Each successful callback passes that
object to `setUser`, even after Settings unmounts. The store protects a
nonempty name from an empty one, but an older nonempty name replaces it.

Use the [TG-13 harness](https://github.com/AgenciaSeniors/TriciGo/blob/be1cac2403593f4da979df9736577c1fb6387c2d/apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx)
in a disposable checkout with the unchanged screen. Begin in Spanish. Let GET
requests resolve normally, but retain one promise resolver per PATCH. Choose
English (E), Portuguese (P), then Spanish (S). Check the choice after each
tap. Deliver each success with the language of its original request and
flush React after each completion. Repeat with unmount and remount after
the first and second taps. Assert the final local choice and profile are S.

| Successful response order | Same mount, final profile | Remount, final profile |
| --- | --- | --- |
| E P S | S | S |
| E S P | P | P |
| P E S | S | S |
| P S E | E | E |
| S E P | P | P |
| S P E | E | E |

All 12 runs ended with Spanish on screen, in i18n and in the simulated
device storage. Eight ended with a different profile language. A separate
probe held just the English response, refreshed the same rider's display
name in the store, then delivered the original snapshot. The prior nonempty
name replaced the newer one. The five existing controls passed. In total
nine passed and nine failed. These observations concern memory and mocked
storage. Neither database ordering nor device behavior was observed.

## Proposal for access review

1. Keep the immediate UI choice and the same-language no-op. Preserve local
   startup priority. Order device writes so a slow earlier save cannot finish
   after a newer one. Keep display changes responsive during slow requests.
2. Serialize profile language writes per signed-in rider outside the Settings
   component. A pending newer choice can replace a queued choice before
   sending it. Never drop the final value merely because it equals the value
   at the start of the sequence. Do not block subsequent writes on an earlier
   rejection. A component ref alone cannot cover the remount cases above.
3. Confirm that the latest intent and current rider still match before
   applying a result. Update only the acknowledged language on the current
   profile. Never restore a captured full row. Discard obsolete work on a
   session change. Do not add logging of profile data or change the service's
   authorization, request shape or other consumers.
4. Keep local choices after failed sync. Distinguish locally selected from
   last confirmed values. Serializing local calls cannot establish the final
   server value after a timeout or an edit from another device. Do not claim
   global ordering or introduce a new server policy here.

## Verification after review

Adapt the delayed-response test to the approved ordering contract. A serial
implementation cannot have three pending requests, so assert bounded
concurrency, final payload and final state instead of waiting for all three
requests. Include a rejected first write, a rejected final write, an unrelated
profile refresh, a remount and slow storage. Repeat the startup tests and the
full client suite. On Android and iOS, confirm the last choice after a relaunch
and check the persisted profile separately using an authorized test account.
The independent review runner was unavailable. Review the proposal before
editing the screen and review the implementation separately.
