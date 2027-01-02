# TG-33 · Recover an empty web category search after reconnecting

## Problem and scope

A rider searching for hotels in Matanzas during an outage sees an empty
list. The browser's online event does not retry the open query. The web
field can also cache an unsuccessful provider lookup as an empty answer.
A rider can keep seeing that answer even after editing and trying again.

Limit this change to the web AddressAutocomplete field and its screen
tests. Do not change the shared ranking, mobile cache, booking, server
queries, radius, permission checks or fees. Coordinate independently
with #2193 and #2194. No changes to page design.

## Steps

1. Reproduce a failed lookup, reconnect and return a synthetic hotel at
   the current origin. Verify the query and original session are reused.
2. Use the existing provider outcome to avoid caching lookup failures.
   Allow one retry on reconnection for an open, empty category search
   with a failed source. Never retry a name search or a usable or successfully empty answer automatically.
3. Scope retry eligibility to the current search generation. Origin or
   text changes, selection and clear invalidate that generation. A retry
   response must not reopen a dismissed field or replace a newer result.
4. Run negative and delayed-response controls, the related screen suites,
   type checking, lint and untranslated text checks.

## Verification commands for the reviewer

From apps/web with dependencies installed:

```sh
../../node_modules/.bin/vitest run webCategorySearch.screen.test addressResults.screen.test addressFieldKeyboard.screen.test addressAutocompleteClean.screen.test untranslatedText
../../node_modules/.bin/tsc --noEmit --incremental false
../../node_modules/.bin/eslint --config ../../tools/lint-rules.config.mjs src/components/AddressAutocomplete.tsx src/screens/__tests__/webCategorySearch.screen.test.tsx
```

## Initial evidence at 64c3d67fa

Before the change, two tests failed. Reconnecting did not issue the
second lookup and retyping the category still produced an empty list.
The successful empty lookup and dismissed field controls passed.

After the change, 75 tests passed across the five suites above. Eight
cover this case, including a failed POI provider, partial results,
duplicate online events, dismissal and a later query winning the race.
Web type checking and i18n parity passed. Targeted ESLint reported no
errors and one existing missing dependency warning for `listId`.

The initial fix only handled events after providers had settled. A slow
failure could arrive after connectivity had already returned.

## Follow-up plan · connection restored before the response arrives

1. Hold a synthetic category lookup open, dispatch online twice, then
   release the provider failure. A successful or genuinely empty answer
   must complete without another request.
2. Track one early online event for the first attempt of the current
   category. Consume it only if the merged results are empty and a source
   failed. Ignore online events during a retry, so a failing retry cannot
   start its own retry. A fresh event after settlement may still recover it.
3. Exercise dismissal, clearing and replacing the query during the wait.
   Check the existing suites, types, lint and language parity again.

## Follow-up evidence and limitations

Three tests failed at 64c3d67fa. The early event was lost, so neither the
single retry nor the repeated outage test could proceed. A dismissed field
also reopened when the failure arrived. Four controls passed.

After the fix, 82 tests passed across the same five suites. The seven new
cases include successful and empty responses, duplicate events during the
retry, a second outage, dismissal, clearing and switching categories.
The browser must still fire an online event. Without that signal, editing
the text can fetch again. These are DOM tests with synthetic locations and
responses. Real connectivity, devices and the Matanzas catalog still need
field checks.

## Review finding · coming back to the field during the first lookup

A category answer no longer opens the list by itself, so a rider who left
the field and came back before the answer saw nothing. Focusing the field
now opens the list while a category search for the current text is waiting
or under way. A list closed by a rider who did not come back stays closed.
Leaving still drops an online event already received, and an event that
arrives after coming back counts again. Five cases cover it.
