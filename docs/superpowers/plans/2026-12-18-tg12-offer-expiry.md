# TG-12 item 5 — driver offer expiry

Check the boundary between the clock helpers, AppState and the actual offer
card. The existing rejection tests press the decline button. Expiry must
call the separate expiry callback once without accepting or refusing a ride.

1. Use the real IncomingRideCard, a fake clock, simulated AppState events,
   synthetic ride data and the screen-test HTTP harness. Keep device time an
   hour ahead of the server. Observe visible seconds and callback arguments.
2. Advance wall time without interval ticks. Resume before, at and after the
   deadline. Cover a card first mounted in the background, a repeated active
   event, an extended offer for the same ride, cleanup and a pending accept.
3. Run negative controls in disposable test copies. Exercise a tap between
   ticks when the server deadline has already passed separately. Distinguish
   what the card requests from the server's actual decision.
4. Run relevant card, store and clock tests, then the driver suite, type
   checking and targeted lint. Record local evidence and remaining work.

No change to dispatch, ride state or telemetry. No live offers. Android
timer suspension, sound, lock screen, push delivery, opening the app and
the server verdict all require separate verification.

## TG-185 reproduction

Use a disposable copy of the driver app. Copy
`apps/driver/src/screens/__tests__/offerExpiry.screen.test.tsx` next to itself
as `expiryBoundaryK.screen.test.tsx` and append the two cases below. Run
`pnpm --filter @tricigo/driver exec vitest run expiryBoundaryK.screen --maxWorkers=1`.
The extra cases are deliberately separate from the nine regression checks.

```tsx
it('does not still advertise a second after the deadline', async () => {
  await show(1250);
  await advance(1500);
  expect(screenText()).not.toContain(countdown(1));
  expectSilentExpiry();
});

it('does not start an acceptance after the server deadline', async () => {
  await show(1250);
  await advance(1500);
  if (!onExpire.mock.calls.length) {
    await press(getButton(tr('home.accept', { ns: 'driver' })));
  }
  expect(onAccept).not.toHaveBeenCalled();
});
```

On 18 December at 08:50 UTC, with driver 1.8.1, Vitest and jsdom, the
following results came from the same simulated offer and corrected clock.

| Driver source | Controls | Text at 1500 ms | Calls to onAccept at 1500 ms | Failed probes |
|---|---|---|---|---|
| master 97b084b7 | 9 passed | Vence en 1s | 1 | 2 |
| [PR 1539](https://github.com/AgenciaSeniors/TriciGo/pull/1539) 5ad721a3, isolated archive | 9 passed | Vence en 1s | 0 | 1 |

At 1249 ms both versions still allow a valid tap. The card recalculates
once a second. A deadline 1250 ms from mount falls between the 1000 ms
and 2000 ms updates. Neither test asks the server to accept a ride.
Coordinate with TG-113 on its late-tap check. Retest the displayed time
and the action separately, including a real device recording. These tests
leave the handling of an already pending acceptance past expiry to TG-113.

## Regression checks

Six independent changes in disposable copies of the card each turned
the suite red. Using phone time broke eight cases, skipping the resume
tick broke four, sending a refusal on expiry broke five, calling accept
twice broke one, ignoring an extended deadline broke one and leaving the
interval running broke one. The unchanged card passed all nine cases.

The focused run included offerExpiry.screen, offerCardReject.screen,
offerCountdown, rideStoreOfferEvents and driverTripActions.screen. All
85 tests passed. Driver type checks, lint on the new file and i18n checks
also passed.

The full driver suite passed all 1460 tests in 161 files with three workers.

## TG-185 implementation plan

**Goal.** Retire the card at its existing server deadline, even between
two one-second updates. Preserve the distinction between an expired
offer, a driver refusal and an acceptance already under way.

1. In `apps/driver/src/screens/__tests__/offerExpiry.screen.test.tsx`,
   promote the two probes above and add checks at 1249 and 1250 ms.
   Separately advance the simulated clock without running timers before
   pressing Accept. A hidden button after a timer fires does not test the
   stale press path.
2. In `apps/driver/src/components/IncomingRideCard.tsx`, keep the existing
   deadline keyed by ride and server expiry, including the legacy fallback.
   Keep the display interval. Add a deadline wake-up for the final
   fractional second. Recompute remaining time with `serverNowMs()`
   and delegate expiry to the existing tick and one-shot effect. A clock
   correction can move the wake-up early. If time remains, schedule
   the remaining delay. Cancel obsolete callbacks on offer replacement,
   backgrounding and unmount. On resume, immediately recompute and
   schedule again only if still live.
3. Coordinate with TG-113 before implementation. PR #1539 already
   checks the deadline inside `handleAccept`. Keep that check and the
   connectivity and verification guards. Do not add a second acceptance
   path or change the behavior of an in-flight request. A stale press
   must never trigger an acceptance haptic or an explicit rejection.
4. Exercise a same-ride reissue with a new expiry, suspension before
   and after the deadline and a pending acceptance. Expect at most one
   expiry event per window. Verify a still-mounted card after a failed
   acceptance rechecks time before permitting a retry.

**Risk and validation.** A stale timer could dismiss a fresh offer.
A delayed JS callback cannot guarantee the exact frame displayed, so
the press guard remains essential. No server deadline, matching, payment
or notification change is proposed. Record the visual transition on a
device independently of the callback check.

## Verification commands for the reviewer

```sh
pnpm --filter @tricigo/driver exec vitest run offerExpiry.screen offerCountdown --maxWorkers=2
git grep -nE 'handleAccept|setInterval|expireDoneRef|deadlineMs' -- apps/driver/src/components/IncomingRideCard.tsx
git grep -n 'offerSecondsLeft' -- apps/driver/src/utils/offerCountdown.ts
```

The separate probes on December 18 at 10:43 UTC repeated the two
failures on the night branch. In an isolated copy with #1539 at 5ad721a3,
the stale-tap check passed and the countdown assertion still failed.

## Plan review

Work ID `tg185-driver-offer-plan`. Dispatch review pending. No verdict
or runtime change. Confirm the current TG-113 head before reviewing.

The reviewer commands passed locally on December 18. The plan review
could not start because the independent runner was unavailable.

### Implementation review (December 18, branch `claude/tg172-185-driver-trip`)

Read against master after TG-113 (#1539). `handleAccept` already refuses a
press at or after `deadlineMs`, so the stale-tap probe passes on master; only
the countdown text and state were left. Implemented as planned, with no
change to the press guard, the accept path or the server deadline.

- `IncomingRideCard` keeps the one-second interval and adds one timeout at
  the deadline itself. It calls the existing `tick`, so the expiry effect
  stays the only place that fires `onExpire`. An early wake-up (clock
  correction) re-arms for the time left. The timeout is cleared on a new
  deadline, on leaving the foreground and on unmount, and re-armed on resume.
- `offerExpiry.screen.test.tsx` adds: expiry at 1249/1250 ms, no "1s" at
  1500 ms, a stale press after the deadline with no timer run, a same-ride
  reissue whose old wake-up must not retire the new offer, a re-armed
  wake-up after resume, and a retry after a failed acceptance past the
  deadline. On the base four failed (both text cases, the reissue and the
  resume case, which all wait for the deadline wake-up).
