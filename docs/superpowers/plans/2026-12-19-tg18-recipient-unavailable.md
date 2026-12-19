# TG-18 · Recipient screen after the full ride read returns no trip

The sender tests cover stopping sharing. The recipient tests cover completed
and canceled trips. An unavailable link is a separate state.

1. Render the recipient page against synthetic full reads. Compare an empty
   result with a failed load. Check the message, home link and absence of a
   map or live polling when the initial read returns no trip.
2. Start from a visible ride. Hold an active update, reapply the current locale to trigger
   a full read and return no trip. Deliver the earlier answer and verify that
   neither route nor map reappears.
3. Check that the tests reject the wrong message and stale content in
   disposable controls. Re-run the related suites with original sources.

The page can receive an empty periodic update for multiple reasons. This
test only models the explicit unavailable result of a full read. It makes
no claim about when the service removes access, or what an already-open
page does without a full refresh. Real device and integrated QA remain open.

## Findings

The empty full read shows the unavailable notice. The failed load shows
a separate error. In both cases the user can leave the page and no map
appears. During a same-language refresh the route stays hidden after
the late update. Tests run in jsdom with the existing fake backend and map.

Swapping the two messages in memory and leaving the old ride visible made
all three checks fail. A separate control cleared the notice on arrival of
the held update and failed the final check. All three passed on unchanged
product code. TG-351 tracks a separate problem when the language changes
during a pending full read.
