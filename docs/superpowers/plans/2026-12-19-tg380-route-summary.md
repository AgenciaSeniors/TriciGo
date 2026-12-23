# TG-380 | Read the same route details before booking

The rider sees stop numbers and endpoint notes in the booking review.
RouteSummary groups them under an explicit accessibility label containing
only addresses. This loses the instructions and makes repeated addresses
hard to distinguish.

1. Render the shared component with localized labels in Spanish, English
   and Portuguese. Check the accessible name against the visible order
   with repeated addresses, distinct notes and two stops. Exercise a
   changed destination, removed notes and compact history rows.
2. Compose the label from each row's displayed title, address and note.
   Omit hidden titles and missing fields. Preserve the existing route
   separator, grouping, layout, translations and booking behavior.
3. Run the new cases, related booking and ride suites, language parity,
   types and lint. In TalkBack and VoiceOver, verify each stop and note
   is spoken once in order and old notes disappear after editing.
   Use synthetic addresses and stop before placing a ride.
