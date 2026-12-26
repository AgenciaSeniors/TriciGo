# TG-10 guest invitation recipient

## Scope

Cover the handoff from the single-use claim in migration 00770 to the SMS
provider. A requester can have a separate ride. Sending the guest invitation
to the requester's phone would expose a link to the wrong recipient. The
event normally carries only the ride ID and event type.

Exercise the unmodified send-sms handler and shared provider selection in
Vitest. Replace the database, both providers, service identity and Deno host
with local fixtures. Never open a network connection. SQL eligibility,
delivery receipts and actual device delivery remain separate checks.

## Acceptance

- Deliver the claim's exact phone and body, including the tracking link,
  even when the incoming event also carries a different number and text.
- A missing claim must skip sending. A claim error must surface as a failure.
- Record acceptance, refusal or timeout only on the matching claimed ride.
  Do not try another provider after an ambiguous result or log a guest
  message through the ordinary SMS path.
- Demonstrate that a temporary copy using the event phone fails. Keep the
  function and deployment settings unchanged.

## Verification commands for the reviewer

Run from the repository root with the existing dependencies.

```sh
node_modules/.bin/vitest run --no-cache --maxWorkers=1 supabase/functions/send-sms/guest-acceptance.test.ts
node scripts/check-ef-pinned-imports.mjs
```

## Local results

On `757db753`, all six tests passed with Vitest 4.1.0. Both the normal
queue event and an event with extra fields delivered the claim's exact
phone and text to the first provider double. A skipped claim and a failed
claim made no provider calls. A timeout and a refusal recorded different
failure reasons. The route table offered two configured providers.

For each negative control, copy the test and its handler and shared
dependencies into a disposable directory, keep the same Vitest version,
make **one** of these substitutions there, and rerun the command above.

| Temporary substitution | Failed cases out of six |
| --- | ---: |
| Use the incoming phone instead of `payload.phone` in the guest branch of send-sms | 4 |
| Use the incoming body instead of `payload.body` in the same branch | 4 |
| Remove the one-provider slice in the guest branch of `_shared/sms.ts` | 2 |

The failures measure the test's ability to catch regressions. The original
handler and shared sender were unchanged. No SMS was sent. No migration,
feature activation or deployment is part of this test.
