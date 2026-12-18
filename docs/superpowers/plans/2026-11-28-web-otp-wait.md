# Web login: exact wait and a clock after too many login codes

Follow-up of #1299 ("Not in this PR": the web login). Same helpers, same messages.

## Problem

`apps/web/src/app/login/page.tsx` handles a 429 from `send-sms-otp` with the raw `err.retryAfterSec`:

- The resend button reads `Reenviar código (86400s)` after the day cap (15 codes per number per day), and a
  malformed `Retry-After` (`Number('Infinity')`) gives `(Infinitys)` and a button that never turns back on.
- The message is `auth.otp_rate_limited_body` ("Espera unos minutos"), wrong next to an hours-long wait.
- The countdown decrements one tick at a time. Browsers throttle timers in a background tab (Chrome to one
  per minute after 5 min), so the wait shown falls behind the real one.
- After a 429 the page moves to the code step, which says "Enviamos un código a …": no code was sent.

## Decisions

1. **Keep the jump to the code step after a 429** (current web behaviour): a code from an earlier send can
   still be valid for up to 30 min.
2. **The resend countdown is a deadline**: `startOtpCountdown` / `tickOtpCountdown` / `otpCountdownLeft`.
   Time that passed while the tab slept counts; a clock set back moves the deadline back with it.
3. **The wait is cleaned once**, with `otpResendSeconds` (broken or zero values give 60 s, nothing waits
   more than a day), and that same number drives the button and the message.
4. **The message says the exact wait**: `auth.otp_rate_limited_wait_minutes` / `_hours` from `otpWait`,
   on the first send and on a resend.
5. **The label is a clock** (`formatOtpCountdown`: `1:00`, `9:42`, `23:59:59`).
6. **Subtitle after a 429 on the first send**: "Escribe el último código que te llegó por SMS al {{phone}}"
   (`auth.otp_subtitle_existing_code`, decision 7 of #1299). A successful send or resend goes back to
   "Enviamos un código a". A 429 on a resend keeps the subtitle as it was: after a send that went
   through, "Enviamos un código a" is still true, and the apps' code screen also keeps its subtitle after
   a resend 429 (cross-review R1, accepted as parity; the test pins it).
7. **A successful resend clears the wait message** (it already cleared the error before sending; the test
   pins it).
8. **An answer for a number no longer on screen changes nothing** (`createOtpSendGate`, as in the apps;
   access reviewer P2). A resend can be out when the person taps "Cambiar número" and sends another
   number: its late 429 held the new number's resend up to 24 h with "Espera 24 h", and its late success
   restarted the new number's clock and showed "Código reenviado". The same for a first send while the
   number is edited (the field stays editable while it is out): a late answer no longer opens the code
   step for the old number. `edit()` on the phone field, the dial code and "Cambiar número"; the gate
   gains `current(ticket)` for the success path. Other errors (paused SMS, generic) still show, as in the
   apps.

## Tests

The web had no test runner. `apps/web/vitest.config.ts` (jsdom, automatic JSX, the `@` alias) and a `test`
script, so `pnpm test` runs it in CI. `vitest` and `jsdom` already sit in the root `node_modules` (root
devDependency and a dependency of `isomorphic-dompurify`), so no package is added.
`src/__tests__/login-otp-wait.test.tsx` renders the page with `react-dom/client` and mocks for
`next/navigation`, `next/link`, `@tricigo/api` (send only), i18n, `useAuth` and the device registration.
It fails on master: `(86400s)`, the vague message and the tick counter.

After #1300 (screen tests) reached master, the merge kept its one-line `apps/web/vitest.config.ts`
(`webScreenConfig`, same jsdom, JSX and `@` alias, include `src/**/*.test.{ts,tsx}`), and the 429 case of
`src/screens/__tests__/smsPaused.screen.test.tsx` now checks the exact wait, the `10:00` clock and the
existing-code subtitle.

## Not in this PR

- A double click on "Reenviar" can send twice before the first answer (no `loading` guard on resend). The
  server's 60 s cooldown answers the second one with 200 and no SMS.
- After going back with "Cambiar número", "Enviar código" is not held by the countdown; sending the same
  number again gets the server's own 429 (and costs a per-IP token). The apps re-enable it on any edit too.
- The wait message stays on screen after the countdown ends (same in the apps).
- `jsdom` comes hoisted from `isomorphic-dompurify`, as for the client, driver and api jsdom tests; no
  package declares it.
