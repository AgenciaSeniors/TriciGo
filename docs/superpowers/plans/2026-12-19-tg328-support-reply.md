# TG-328 · Support reply failure and draft recovery

[Issue](https://edua56621636.atlassian.net/browse/TG-328) · Base `a42a5461` · Plan awaiting independent access review.

A person who sends a support reply needs to know if the send failed and be able to retry without rewriting it. Investigate the write and the subsequent thread reload separately. Keep TG-245 first-read handling and TG-335 control labels outside this change. Reconcile driver changes with PRs #1647 and #1609 before any driver implementation.

## Boundaries

| Surface | Handler | Current behavior |
| --- | --- | --- |
| Passenger | `apps/client/app/profile/ticket-detail.tsx` | Logs the rejection through the logger and clears the draft after a successful insert. |
| Driver | `apps/driver/app/profile/ticket-detail.tsx` | Writes a console warning on rejection and clears the draft after a successful insert. |
| Web | `apps/web/src/app/support/[ticketId]/page.tsx` | Clears immediately, then restores the trimmed submission on rejection. |

Each route calls `supportService`. The access detector also flags the mobile auth stores, API client and `packages/api/src/services/support.service.ts`. There, `sendMessage` inserts into `ticket_messages`, selects a single result and throws on an error. Each route catches its own reload errors in `fetchData`. Preserve session checks, ticket ownership, visibility and closed-ticket rules. No new reads, persistence, role or policy changes. Never include message text, raw errors or account details in feedback or telemetry.

## Verification sequence

1. Mount each real route with a synthetic signed-in owner, open ticket and empty thread using the screen harness and fake Supabase. Hold the message POST until the button is disabled.
2. Reject the POST. Assert the original draft, one request, an enabled retry and a visible failure message with retry guidance. Confirm a manual retry sends exactly once and clears the warning and submitted draft on success.
3. Type a second draft while the first request is pending. Resolve and reject separately. Check that the later edit survives both outcomes. Also check outer spaces in an unchanged draft.
4. Accept the POST and fail the subsequent message GET. A failed refresh must never prompt a duplicate send. Keep a normal success and a closed ticket as negative controls.

## Proposed work after review

- Add regression cases to the mobile support screen suites and a web ticket-detail screen suite. Run them before changing the routes.
- Keep the untrimmed draft visible. Capture the exact input at submission and trim only the payload. Lock duplicate submissions until settlement. On success clear only an unchanged draft. On failure leave the current draft untouched and show a persistent, localized inline warning with an explicit manual retry path. If the outcome is ambiguous, advise checking the thread before retrying. Never resend automatically.
- Scope state to the active user and ticket. Ignore stale completions after a change of owner, ticket or mount. Clear feedback on retry and success. Keep refresh failures separate from submission failures.
- Use accessible live feedback beside the composer, verify screen-reader announcement and focus, and check Spanish, English and Portuguese strings for parity. Re-run regression and control cases, type checks and lint. Verify keyboard layout, offline recovery and an actual retry in isolated Android, iPhone and browser test environments with synthetic accounts.

## Synthetic evidence

The temporary Vitest screen tests used the real API service and fake HTTP handlers on a disposable checkout. They loaded the ticket first, held the first POST with a deferred promise and checked that the send control was disabled before releasing it. The offline handler threw a TypeError. The refused write and refused reload returned HTTP 400 on different requests. All data was synthetic. No request went to a live service.

| Scenario | Passenger | Driver | Web |
| --- | --- | --- | --- |
| Network exception | Silent | Silent | Silent |
| Write refused | Silent | Silent | Silent |
| Refused after editing | Kept second draft, silent | Kept second draft, silent | Restored first draft over second, silent |
| Refused with outer spaces | Preserved, silent | Preserved, silent | Trimmed, silent |
| Accepted after editing | Lost second draft | Lost second draft | Kept second draft |
| Accepted without editing | Cleared and displayed | Cleared and displayed | Cleared and displayed |
| Accepted, reload failed | No resend | No resend | No resend |
| Explicit retry after refusal | One saved row | One saved row | One saved row |
| Closed ticket | No composer | No composer | No composer |

For a plain rejection all three screens showed unchanged text, kept the draft and re-enabled send after one POST with no second message GET. The adverse ordering cases typed `uno`, submitted, then replaced the field with `dos` and verified its value before releasing the first POST. The web refusal brought back `uno`. Mobile success cleared the field even though the pending request contained only `uno`.

The nine scenarios per route yielded 14 failing and 13 passing checks. Each scenario counts once, even when both the warning and draft checks fail. The retry control checked only recovery and row count. These screen tests do not establish native rendering, speech behavior, real network delivery or server authorization.

The existing support screen suites also passed on this base. Passenger and driver each passed all six cases in `supportTickets.screen.test.tsx`. Web passed all seven cases in `supportReport.screen.test.tsx`.

## Plan review

Proposed work ID `tg328-support-reply-plan`. Access review is pending because the opposite-model runner is unavailable. No verdict has been issued. Recheck the route owners and open PRs before the implementation. Request review of the final code separately.
