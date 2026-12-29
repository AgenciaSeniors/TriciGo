# TG-509 · Keep the driver email receipt tied to the request

## Evidence before changing the app

On 2026-12-29 at 16:41–16:43 UTC, driver 1.8.1 at 21da320ab ran as an
Expo web export on Linux Chromium. Touch viewports were 320 × 640,
360 × 703 and 412 × 915. Only local test responses were allowed.

1. In “Continuar con mi correo”, enter primero@example.invalid and tap
   “Enviarme el enlace”. Delay the local response to send-login-email-link.
2. Assert that the one request contains the original address and driver app.
   Before the response arrives, replace the input with segundo@example.invalid.
   [The field is editable while the spinner is visible](../../qa/driver-round/tg509-pending.png).
3. Return HTTP 200 from the fixture. Assert that “Revisa tu correo” names the
   submitted address. [The receipt shows the second address](../../qa/driver-round/tg509-receipt.png)
   at all three sizes. The route made no second request. All three
   [controls without an edit](../../qa/driver-round/tg509-control.png) passed.

This is a display mismatch. No message was sent and no account was accessed.
The test cannot determine mail delivery. Native confirmation remains open.

## Proposed change pending access plan review

In apps/driver/app/(auth)/email-login.tsx the request and markLoginStarted
use the trimmed value captured at submission. The success view instead
renders the current input. Replace the success boolean with the submitted
address or null. Set it only after the existing success path completes.
Use it for the conditional receipt text. Preserve validation, failure
recovery and the same response for all accounts. Keep the address in screen
state only. Leave services, link handling, routing and translations alone.

Check PR #1289 before editing, as it also changes the receipt. Add a
deferred response test in apps/driver/src/screens/__tests__/emailLogin.screen.test.tsx.
Prove it fails on the current code before fixing. Assert one request, the
original trimmed address in the receipt and no edited address. Exercise
retry after a failed request with a different address. Check that leaving
and reopening the screen starts with a fresh form.

## Verification commands for the reviewer

From the repository root with dependencies installed, use the existing
suites and inspect the values used by the form.

```sh
sed -n '34,128p' 'apps/driver/app/(auth)/email-login.tsx'
(cd apps/driver && ../../node_modules/.bin/vitest run emailLogin.screen.test login.screen.test verifyCode.screen.test)
```

The baseline passed 49 tests in those three files. The delayed response
case above failed independently. Rerun both after the fix, then repeat
with a test build on Android and iOS. Do not use a real mailbox.
