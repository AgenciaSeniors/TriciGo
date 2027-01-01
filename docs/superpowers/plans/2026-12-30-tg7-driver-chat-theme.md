# TG-7 · Driver trip chat follows the phone

Complete the route-only follow-up from #2189 on master 21da320ab. Leave
the app scheme, the independently changed ChatInput, and the shared
components untouched. Read the existing phone store at the route and
pass a single scheme to the screen, header, separator, bubbles, typing
indicator and composer. Keep the driver's own message ink on orange.
Check status icons, the empty state, presence contrast and draft retention.
Do not change message transport, access, reporting, ride or keyboard logic.

## Plan review

Eduardo authorized a visual-only exception on this route. No plan verdict
is claimed. Access and dispatch code review by Claude remains pending.

## Verification commands for the reviewer

From the root with dependencies installed:

```sh
printf '%s\n' 'apps/driver/app/chat/[rideId].tsx' | node scripts/review-areas.mjs --stdin
(cd apps/driver && ../../node_modules/.bin/vitest run chatScreen chatRiderName chatLayout chatQuickReplies chatMetadataContrast chatOutbox lightGreyContrast)
```

Exercise a scheme change during composition, an unread incoming message,
an empty conversation, the offline queue and retry. Verify both themes in
Spanish, English and Portuguese with large type and the keyboard on Android
and iOS separately. Check the combined result with #2189 before integration.
