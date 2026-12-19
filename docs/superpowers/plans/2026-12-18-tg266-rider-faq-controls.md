# TG-266 · Rider Help search controls and review checklist

**Status: fixed** on 2026-12-18. `apps/client/app/profile/help.tsx` applies
`stripAccents(value).toLowerCase()` to the trimmed query, the translated
question and the interpolated answer separately. The `TG266_REPLAY` guard is
gone, so the six accent variants always run. Before the change they failed
(6 failed, 7 passed); after it, all 13 pass. Android and iPhone keyboard
checks remain pending.

## Scope

The [original report](https://github.com/AgenciaSeniors/TriciGo/pull/1672)
reproduced the web and rider difference. This delivery adds executable
controls for both sides of the rider filter, preserving the currently
visible wording, plus separate failing inputs for the future correction.
No product change is part of this delivery.

## Acceptance for a future change

The only product file would be `apps/client/app/profile/help.tsx`. In its
FAQ filter, apply `stripAccents(value).toLowerCase()` to the trimmed
query, translated question and already interpolated answer separately.
Use the existing export from `@tricigo/utils`, whose decomposition and
combining-mark range match the web Help page. Keep substring matching
and the 300 ms debounce. Display the original strings. Do not combine
fields, change the ten entries, or send the query to a service.

Keep ticket creation, contact links, session, linked ride selection,
history and remote reads unchanged. The route calls supportService and
rideService. Review access and dispatch against their checklists before
changing it. Roll back the filter alone if matching regresses. Verify
accented and plain input with Android and iPhone keyboards, including
composed and decomposed input, and compare the same terms on web.

## Verification commands for the reviewer

Run from the repository root with the test file in this branch.

```sh
printf '%s\0' apps/client/app/profile/help.tsx | node scripts/review-areas.mjs --stdin
pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 helpAccentSearch.screen helpCancellation.screen supportTickets.screen
pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 helpFaq.screen
```

## Additional failing inputs

Run the six known failures and the seven controls without editing the screen.

```sh
TG266_REPLAY=1 pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 helpAccentSearch.screen
```

The first two variants must match a question and the next two an answer.
The last two check Unicode decomposition and a mark present only in the
query. All use the same assertions as the passing controls. Remove the
environment guard with the filter fix after plan approval. The default
run reports these six as skipped. No real tickets, calls or rides are needed.

## Local evidence

On `5010211f` the expanded screen suite failed on the six extra inputs
and passed the seven controls. In an isolated copy, removing the query
lowercasing and hiding the tenth entry on a blank query made the seven
controls fail. With the original route, all 19 client tests across the
three files and all four web FAQ cases passed. Client types passed.
Lint reported 63 warnings in unchanged files and no errors. These
results concern simulated screens and do not verify phone keyboards.

## Plan review

Work id `tg266-rider-faq-z-plan`. The runner prerequisite and plan
context commands both reported the missing personal cross-review
runner for Codex. No round started and no verdict was issued. Prepare
the context again with areas `access,dispatch` when the runner is
available. The executable controls and checklist are independent of
the unapproved runtime change.
