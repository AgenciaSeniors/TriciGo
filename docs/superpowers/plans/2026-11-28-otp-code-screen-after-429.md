# Offer the code screen after a 429 on the app logins

Follow-up of #1291, suggested by the Codex bot in that PR. Eduardo agreed to a separate PR.

## Problem

When `send-sms-otp` answers 429, the rider and driver logins (`apps/{client,driver}/app/(auth)/login.tsx`)
show the wait and keep "send code" off. A code from an earlier send can still be valid: since 00705 a
resend repeats the live code, and a code lives up to 30 min. With the daily cap (15 per number) the person
can wait almost 24 h holding a code that works, with no way to type it. The web login already moves to
the code step after a 429.

## Decisions

1. **Always offer it after a 429 for the number on screen.** `send-sms-otp` does not say whether a live code
   exists, and the offer is decided in the app from the 429 alone, so it adds no way to learn whether a number
   got an SMS recently (see "Límites aceptados" in CLAUDE.md § "Freno de SMS de login"). A 429 already says that
   a number hit a cap. A 429 from the per-IP limit also shows it; for someone with no code it is one tap back.
   Known and older than this PR (access reviewer, P3): `verify-otp` answers `expired` when there is no live code
   and `invalid` when there is one, to anyone who tries a code; each try costs one of the 5 attempts on the code
   and one of the 20 daily failures for the number. Whether to merge those answers is a separate decision.
2. **Offer, do not jump** (the web jumps). The login keeps the wait message in view, and the person picks
   "¿Ya te llegó un código? Escríbelo". Jumping to a code screen when there may be no code reads as "we sent
   you one".
3. **Tied to the number that got the 429.** The block keeps the normalized number. `createOtpSendGate`
   already drops a 429 that arrives after the number changed, and any edit of the number (or the demo dial
   code) clears the block, so the offer cannot carry the wrong number.
4. **The code screen's resend timer starts with what is left of the server's wait**, passed as the `wait`
   route param (whole seconds left when the offer is tapped, cleaned with `otpWaitSeconds`). Without the
   param it starts at 60, as today.
   The countdown is a deadline (`startOtpCountdown` / `tickOtpCountdown`): a clock that goes forward is time
   that passed (the app may have been in the background), so it counts; a clock that goes back is the phone's
   time being changed, and the deadline moves back with it so the wait does not grow (dispatch reviewer, P3).
   Accepted: tapping the offer after the block ended but before its `setTimeout` fired (coming back from the
   background) passes `wait=60`, so the resend stays off for 60 s the server may not require (dispatch reviewer,
   P3; the window is a moment and the cost is one minute).
5. **The resend 429 on the code screen is cleaned too** (`otpWaitSeconds`): it took `retryAfterSec` raw, so a
   malformed Retry-After could show "Infinitys".
6. **The countdown is a clock** (`1:00`, `9:42`, `23:15:02`) instead of `60s`: a day-cap wait would read
   `86400s`.
7. **Subtitle on the code screen** when it opens from the offer: "Escribe el último código que te llegó por
   SMS al {{phone}}". The usual one says "Te enviamos un código", which is not true after a 429. "El último":
   an older SMS can carry a code that was replaced (00705 issues a new code after 20 min or with fewer than 2
   attempts left, and `verify_cuba_otp` only checks the newest row).
8. **Resend 429 on the code screen shows the exact wait** in the error line, as the login does; the toast keeps
   only its title, because toasts show one line and "Espera unos minutos" read wrong next to an hours-long
   countdown (access reviewer, P3).
9. **A double tap on the offer is ignored** for one second, so it cannot stack two code screens (access reviewer,
   P3). `Math.abs`, so a clock set back cannot hold the button.
10. **The `wait` the login passes is a countdown started at the 429** (`otpResendWaitParam(block, now)`), so a
    clock set back between the 429 and the tap does not make it grow (access reviewer, P3).
11. Accepted (access reviewer, P3): `tricigo://verify-otp?phone=…&wait=…` opens for a signed-out person and can
    hold the resend button up to a day or drop it to 1 s. Only the local button reads it; the server limits do
    not change, and the `phone` param already opened the screen for any number.

## Pieces

- `packages/utils/src/otpWait.ts`: `otpResendSeconds`, `otpResendWaitParam`, `parseOtpResendWait`,
  `otpSecondsLeft`, `startOtpCountdown`, `tickOtpCountdown`, `otpCountdownLeft`, `formatOtpCountdown`, with
  tests in `__tests__/otpWait.test.ts`.
- Both logins: block state holds `{ untilMs, phone }`; ghost button under the wait message while blocked.
- Both `verify-otp.tsx`: read `wait`, start the timer with it, pick the subtitle, format the label, clean the
  resend 429.
- Locales es/en/pt `common.json`: `auth.have_code_enter_it`, `auth.otp_subtitle_existing_code`.

## Not in this PR

- The web login takes `retryAfterSec` raw for its timer and shows `(${n}s)`; same fix, separate PR.
- While SMS are paused (503 `sms_paused`) a code from before the pause also still works; the code screen
  already says so on resend (`sms_paused_resend`), the login does not offer the screen.

## Verification

Unit tests (red without the helpers), `pnpm check-types`, `pnpm check:i18n`, the tuteo and accents guards.
No React Native renderer in the repo, so the screen wiring is checked by types and by reading; no device run
from this PC (no dev client here).
