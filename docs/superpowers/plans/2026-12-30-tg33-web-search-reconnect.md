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

## Evidence and limitations

Before the change, two tests failed. Reconnecting did not issue the
second lookup and retyping the category still produced an empty list.
The successful empty lookup and dismissed field controls passed.

After the change, 75 tests passed across the five suites above. Eight
cover this case, including a failed POI provider, partial results,
duplicate online events, dismissal and a later query winning the race.
Web type checking and i18n parity passed. Targeted ESLint reported no
errors and one existing missing dependency warning for `listId`.

The browser event only retries a failed, settled lookup while the field
is open. If connectivity returns before failure is reported or the browser
does not fire the event, editing the text can fetch again. These are DOM
tests with synthetic locations and responses. Real browser connectivity,
device behavior and the actual Matanzas catalog still need field checks.
