# TG-273 · Company registration after a lost response

1. Exercise the rider form and both web surfaces with intercepted HTTP.
   Separate a dropped request before commit from a dropped response after
   commit. Verify the first failure keeps the form and the draft owner.
2. Count committed synthetic accounts separately from HTTP requests.
   Expose the desired single-account invariant in an opt-in reproduction.
   Check rollback and account switches independently of the unresolved case.
3. Plan durable idempotency and compatibility with TG-234 and TG-134,
   without changing the application or the database.

## Reproduction and limits

[TG-273](https://edua56621636.atlassian.net/browse/TG-273) follows the
[atomic registration plan](2026-12-18-tg234-company-registration-retry.md).
A rollback leaves no new account. Losing the response *after* the
transaction commits leaves one account and a form that can be submitted
again. At `5010211f` all three forms send the same fields on the second
press, with no identifier for the original submission.

The controls and opt-in probes use the actual forms, session checks,
`corporateService.submitClientRequest` and a local HTTP interceptor in
jsdom. The fixture in `packages/screen-test/src/corporateRequest.ts`
models one new account per accepted call without a key, as suggested by
the unconditional call to `register_corporate_account` in 00791. Its
second mode models the proposed receipt lookup if a key is supplied.
Its byte comparison only covers identical synthetic payloads. It does
not run PostgreSQL, enforce authorization or prove concurrency safety.
No real submissions, accounts, balances or network requests were used.

| Caller | Loss before commit, retry | Loss after commit, retry |
| --- | --- | --- |
| Rider app, profile company request | One account | Two synthetic accounts |
| Web `/empresas/registro` | One account | Two synthetic accounts |
| Web `/profile/corporate` | One account | Two synthetic accounts |

The rider also receives no success callback on the lost response and
cannot submit that interrupted draft from a different account. The
post-commit probes verify both request bodies are equal before requiring
one account. They failed with two IDs at the base above and in a separate
archive of [#1686](https://github.com/AgenciaSeniors/TriciGo/pull/1686)
at `0285dae5` with just the new test files and test package export added.
The harness control replays one key, rejects changed data, and accepts a
new intent with the same business name. Removing receipt persistence in a
temporary fixture copy made that control fail on the second synthetic ID.

## Proposed implementation after review

**Goal.** A retry of the same logical submission must return its original
account without creating another account, employee membership or wallet.
Two deliberately distinct submissions may use the same company name.

1. **Requester and intent.** Give each new submission a random UUID
   before the first network operation. Keep one in-flight promise for
   concurrent taps. Store the key durably under the draft owner before
   sending. Use approved device storage and a shared web draft identity
   across both routes. Keep only opaque identifiers and status in storage.
   Do not persist names, phone numbers or the request body for this fix.
   If storage fails, stop before sending. Use a transactional local claim
   across browser tabs to avoid independent keys for the same draft.
2. **Forms.** Update the submit handlers in
   `apps/client/src/components/CorporateRequestForm.tsx`,
   `apps/web/src/app/empresas/registro/page.tsx` and
   `apps/web/src/app/profile/corporate/CorporateRequestForm.tsx` together.
   Reuse the key on a timeout, reconnect, reload or remount. Verify the
   original draft owner again. Never carry one user's draft to another.
   Ignore a late response for a different owner or draft. After a lost
   acknowledgement, recover the authenticated owner's pending submission
   before offering edits or a new request. An explicit new action starts
   a new intent. Never silently rotate a key on error or mismatch. Follow
   the current validation and payment choices when integrating #1686.
3. **Service.** Extend `submitClientRequest` in
   `packages/api/src/services/corporate.service.ts` with the caller's
   stable key. Keep `p_expected_user_id`, validate the current session and
   call a separately named versioned RPC with a required UUID. Do not
   generate a key per network attempt. On a missing endpoint or ambiguous
   response keep the draft and fail closed. Never retry via the older
   unkeyed RPC or separate detail writes.
4. **Database.** Select a new migration number at implementation time.
   Preserve 00601 and 00791 unchanged. Start from the verified live
   contract. In a private, server-only receipt table enforce a unique
   (authenticated owner, request UUID) pair. Bind it to a server-computed
   digest of the normalized business fields, including all request details,
   hours, defaults and nulls. Preserve explicit validation and size limits.
   The versioned entry point validates the session and expected owner
   before any lookup. A unique insert claims the intent. The winner calls
   the existing transactional registration and records the account ID
   before committing. An exception rolls back both claim and registration.
5. **Concurrency.** A competing insert for the same pair must wait for
   the winner or proceed after its rollback. On conflict, read the
   committed receipt in a fresh statement, compare the digest and return
   only the caller's authorized original account if it matches. Reject
   changed fields with a stable conflict code. A missing or inaccessible
   original account must never trigger another registration. Reconcile
   remounts through an authenticated owner-only lookup returning minimal
   status. Keep receipt tombstones through the retry window. Do not
   expire an unresolved request into a silent new registration.

**Alternatives and risks.** Disabling the button alone cannot cover
reloads. Matching names, tax IDs or phones would reject distinct requests.
A client key without atomic uniqueness cannot handle racing requests.
Old callers of 00791 remain unprotected until upgraded. Decide receipt
retention, cross-device recovery and how to distinguish a deliberately
new request from a retry after local storage was cleared before shipping.
Do not infer intent solely from company details or merge existing duplicates.

## Acceptance and rollout checklist

- [ ] Run the current probes first. When the keyed implementation lands,
  make all three opt-in tests unconditional and require the same nonempty
  UUID and owner on retry. Preserve the before-commit and account-switch
  controls. Add double tap, remount, two web tabs, changed payload,
  logout, storage error, unavailable versioned RPC and explicit new intent.
- [ ] [Access](../../review/access.md). Restrict grants and search path.
  Keep receipts inaccessible to API clients. Derive the owner from
  `auth.uid()`. Verify anonymous and mismatched-owner calls cannot read
  or create anything. Replaying a known key as another user must never
  reveal or return the original user's account. Do not log raw payloads.
- [ ] [Money](../../review/money.md). Confirm exactly one account, one
  initial admin membership and one wallet for a committed intent. Verify
  no direct client-controlled balance, role or status and no duplicate
  bonus, charge or notification on replay.
- [ ] [Schema](../../review/schema.md). Rehearse in isolated fixtures under
  `supabase/tests/<number>/`. Prove failure without the new migration,
  apply it twice, and test simultaneous requests on separate connections,
  rollback of the first claimant, conflicting details and lost responses.
  Verify complete persisted details and exact row counts by account ID.
- [ ] Confirm the device and browser flows in authorized QA with synthetic
  identities. Deploy the server contract first only after approvals.
  Preserve the legacy endpoint during client rollout. If rollback is
  required, disable new submissions safely, preserve receipts, and
  reconcile pending requests before reopening. Never downgrade a retry
  to an unkeyed create.

## Verification commands for the reviewer

Run from the PR root with locked dependencies. The normal commands
passed 10 rider, 34 web and one fixture check. Three known failures are
opt-in. Type checking passed in both apps.

```sh
corepack pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 companyRequestReplay corporateRequestForm
corepack pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 companyRequestReplay businessRequestForms
corepack pnpm --filter @tricigo/screen-test exec vitest run --maxWorkers=1 corporateRequest
corepack pnpm --filter @tricigo/client check-types
corepack pnpm --filter @tricigo/web check-types
```

Run each command below separately. Expect a nonzero exit on the unchanged
forms. The client reports one failed assertion and two passing controls.
The web reports two failed assertions and two passing controls. Only the
specific expectation of one account receiving two counts as reproduction.

```sh
TG273_REPLAY=1 corepack pnpm --filter @tricigo/client exec vitest run --maxWorkers=1 companyRequestReplay
TG273_REPLAY=1 corepack pnpm --filter @tricigo/web exec vitest run --maxWorkers=1 companyRequestReplay
```

## Plan review

Proposed work ID `tg-273-corporate-replay-plan`. Areas access, money
and schema. Independent review pending. The personal runner is unavailable
in this workspace. Record findings and disposition before implementation.
This delivery contains QA and planning only.
