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
6. **Subtitle after a 429**: "Escribe el último código que te llegó por SMS al {{phone}}"
   (`auth.otp_subtitle_existing_code`, decision 7 of #1299). A successful send or resend goes back to
   "Enviamos un código a".
7. **A successful resend clears the wait message** (it already cleared the error before sending; the test
   pins it).

## Tests

The web had no test runner. `apps/web/vitest.config.ts` (jsdom, automatic JSX, the `@` alias) and a `test`
script, so `pnpm test` runs it in CI. `vitest` and `jsdom` already sit in the root `node_modules` (root
devDependency and a dependency of `isomorphic-dompurify`), so no package is added.
`src/__tests__/login-otp-wait.test.tsx` renders the page with `react-dom/client` and mocks for
`next/navigation`, `next/link`, `@tricigo/api` (send only), i18n, `useAuth` and the device registration.
It fails on master: `(86400s)`, the vague message and the tick counter.

## Not in this PR

- A double click on "Reenviar" can send twice before the first answer (no `loading` guard on resend). The
  server's 60 s cooldown answers the second one with 200 and no SMS.
- The code step shows the phone as typed (`phone`), and verifies `normalizedPhone`, the number sent. If the
  number is edited while a send is out they differ; older than this change.
