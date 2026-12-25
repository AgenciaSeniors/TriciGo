# Deleting a TriciGo account

All three entry points call `authService.deleteAccount()` for the signed-in
account. Losing access affects the account across roles. Signing up again
with the same number creates a new account. Check the balance and any
unsettled activity before confirming. Ride and financial records can
remain in anonymized form.

- Rider settings show an alert with a destructive confirmation. There is
  no text field in this flow.
- Driver settings open `DeleteAccountSheet` on both iOS and Android. The
  sheet guards repeat taps and clears the word on close. The web page at
  `/account/delete` waits for authentication before showing its form. Both
  forms trim and uppercase the input and compare it with `ELIMINAR` in
  every language. The page also offers a mail link for help with access.
- Migration 00657 gates `prepare_account_deletion` on unfinished rides
  (including scheduled rides and accepted invitations), open reports
  against the user or disputes involving them, negative wallet balances
  and unfinished payments started within two hours. The function prepares
  settlement and anonymization in one transaction. Auth deletion follows
  separately. Storage cleanup is best effort. Avoid promising simultaneous
  removal of all records.

## Sign in with Apple

Apple asks apps to revoke its permission when the account is deleted. No
Apple token is stored. The app asks for a fresh code right before deleting
(`apps/<app>/src/lib/appleDeletion.ts`) and `delete-account` exchanges and
revokes it after the account is gone (`_shared/apple-revocation.ts`).

- Only for an account whose session lists `apple` in its providers.
- On an iPhone, Apple's sheet opens after the confirmation. On Android, or
  if the sheet is closed or fails, an alert says how to remove TriciGo by
  hand (`support.apple.com/102571`). From there the person can stop or
  delete the account anyway.
- The server revokes only when the code belongs to the Apple ID of the
  account, and only for the app the code came from.
- Nothing at Apple blocks or undoes a deletion. The result is one line in
  the function's log: `Apple permission revoked`, or `skipped` or `failed`
  with a reason. The answer carries only the status; when a code was sent
  and it is not `revoked`, the app says how to remove TriciGo by hand.
- It needs the secrets of `docs/APPLE_ACTIVATION_RUNBOOK.md`, section
  "Revocar el permiso al eliminar una cuenta". Without them the log says
  `not_configured`.
- The web page `/account/delete` cannot open Apple's sheet. It tells the
  person, before deleting, to remove TriciGo by hand, with Apple's link.
- Not covered: the panel's deletion of unfinished sign-ups.

## Refusals

The `delete-account` function returns a reason for a refusal. The API
preserves the supplied message and the three clients display it, even
when the interface language differs. An unexpected error leaves the
outcome uncertain. Check the account state before another attempt.

Use fake HTTP responses to cover cancellation, incomplete confirmation,
a refusal for each blocker and a lost response. Keep real account and
storage operations outside these checks.
