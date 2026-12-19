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

The `delete-account` function returns a reason for a refusal. The API
preserves the supplied message and the three clients display it, even
when the interface language differs. An unexpected error leaves the
outcome uncertain. Check the account state before another attempt.

Use fake HTTP responses to cover cancellation, incomplete confirmation,
a refusal for each blocker and a lost response. Keep real account and
storage operations outside these checks.
