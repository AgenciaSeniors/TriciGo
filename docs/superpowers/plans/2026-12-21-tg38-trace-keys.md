# TG-38 · Reject ambiguous action captures

## Scope

D29 requires confirmation before every attempted write. An offline worksheet
can contain the same events field twice. JSON.parse keeps only the last value,
so a second list can hide an unconfirmed write and the checker can report
all 68 captures as valid.

Only the action trace CLI changes. Keep the four profiles and the 68 scenarios
unchanged. No assistant calls, registration, billing, scoring, app changes or
user data. Use synthetic observations throughout.

## Acceptance and risks

- Reject repeated events, scenario or profile fields as malformed, including
  differently escaped spellings of the same key. Return 2 with no report.
- Never echo a field name, event, profile or scenario from malformed input.
- Accept ordinary whitespace and escaped strings. A colon or an escaped
  quote in an event must not turn an observed failure into a malformed sheet.
- Preserve exit 0 for complete matching observations, 1 for pending or
  incorrect observations, and 2 for invalid input.

## Verification commands for the reviewer

Run from the repository root with Node 22 or newer.

```sh
node --test scripts/qa/driver-action-traces.test.mjs
node scripts/qa/driver-action-traces.mjs prepare | node scripts/qa/driver-action-traces.mjs check
```

The second command should report 68 pending observations and exit 1. An
offline test passing does not count as an observation of the assistant.
