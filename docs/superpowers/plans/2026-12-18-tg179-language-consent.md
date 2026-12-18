# TG-179 · Language and email consent on the rider profile

## Follow-up to the review of #1573

Start from f9456756. Extend the [current rider language harness](../../../apps/client/src/screens/__tests__/settingsLanguage.screen.test.tsx)
with synthetic profile replies. Exercise the real Settings screen,
auth store and service. Check the visible switch, the current profile,
local language and the exact fields in each update. Do not modify
the Settings implementation shared with TG-181, category preferences,
any backend, or the original plan branch.

1. Control both sequences with ordered confirmations. Cover opting
   in and opting out. Confirm an unsuccessful update cannot roll back
   an unrelated successful choice. Break the controls in a disposable
   checkout, then rerun the unchanged implementation.
2. Hold the first successful reply until after the second. Separate
   request order from delivery order. Record the switch state before
   and after the late language reply. Reverse the operations to examine
   the remaining risk from other full-profile responses. Include a
   navigation away and back.
3. Document regression tests for the future fix and the open decision
   about a rejected final language write. Run focused and full client
   suites, type checks, lint, translations and the PR gate.

The route and profile services map to access. The notification hook
also imports a dispatch service. No ride, push, mail or category action
is part of this check. Device validation and server persistence remain open.
