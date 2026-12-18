# TG-171 — rider contact refresh ordering

## Goal and scope

A successful refresh of Profile → Trusted contacts must replace an old error,
even when it returns no rows. A response from an earlier read must never
replace a later result. #1562 covers the normal focus path and documents a
sequential recovery failure. This investigation covers returning from the
background and a focus read still in flight when the app becomes active.

Use the current screen and service in jsdom with synthetic HTTP. No device,
account, contact changes, sharing, SOS or notifications. Limit this branch to
the plan and screen tests. The application change below needs an independent
access review before implementation.

## Investigation

1. In a new screen suite, dispatch background and active through the real
   refresh hook. Check a replacement, an empty result and a failed refresh.
   Remove the active event temporarily. Each check must fail.
2. Return an error, then recover on active. Separately hold a focus request,
   settle the newer active request, then release the old response. Check both
   stale data and stale failures. Use controlled promises instead of sleeps.
3. Report failing cases separately with runnable steps. Keep the green
   controls in CI. Check the related safety suite, types and lint.

## Proposed application change for independent review

In `apps/client/app/profile/trusted-contacts.tsx`, give each read a monotonically
increasing identifier. Only the current read may set rows, error or loading.
Clear the previous error on current success, including an empty list. Invalidate
pending reads on cleanup and clear previous rows and error on account change.
Keep the refresh trigger in `apps/client/src/hooks/useRefreshOnFocus.ts`
and preserve manual retry. Do not change the contact service, filters or RLS.
Check pull-to-refresh termination independently of the initial loading state.

Risks include exposing a prior user's rows, concealing a current error and
leaving the spinner active. Review add, toggle and delete while a read is in
flight before choosing how those writes invalidate pending reads. A two-account
device check is still needed. These screen tests cannot verify authorization.

## Verification commands for the reviewer

```sh
sed -n '29,103p' apps/client/app/profile/trusted-contacts.tsx
cat apps/client/src/hooks/useRefreshOnFocus.ts
sed -n '18,36p' packages/api/src/services/trusted-contact.service.ts
pnpm --filter @tricigo/client exec vitest run safetyContacts.screen
```
