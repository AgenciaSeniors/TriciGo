# Panel sign-in, invitations and recovery

The five entry screens are excluded from the protected-page middleware
matcher. Opening them grants no panel privileges. A protected request
still requires a valid active account and a panel role. Middleware can
accept a matching pending team invitation for an eligible account.
An account without access can reach `/sin-acceso`. A restricted route
can instead redirect an authorized panel user to the role's home.

## Sign-in and role destinations

The login page offers Google and email with password. It filters the
requested internal return path with `safeInternalPath`. The role home
is `/launch-pulse` for marketing and `/` for operators, admins and super
admins. A permitted return path can open directly. On the no-access
screen, the alternate Google action signs out before account selection.

## Invitation acceptance

The invitation page checks the link's status through `teamService`.
Only a pending invitation offers acceptance. The invited address can
use matching Google sign-in or the email code form. Reopening the code
form without requesting a new code preserves the existing code.
Requesting another code supersedes the previous one.

The code form checks six digits and matching passwords of at least
eight characters. It asks for a name when the address is known to be
new. The service applies additional account eligibility checks. The
code flow sets a password even for an eligible existing account. A
failed automatic sign-in after acceptance does not undo acceptance.
The fallback is normal sign-in with the new password.

## Password recovery

The forgot-password screen requests a reset link. Its generic success
message does not establish that an account exists. The reset page checks
for the recovery context in this tab. A regular session alone cannot
change a password through this route. The form requires matching values
of at least 12 characters with uppercase, lowercase, digit and special
character checks. The successful flow requests global sign-out.

## Local checks

The middleware matcher excluded all five paths. Local role checks
verified each home and access to team management, live map and campaigns.
For simulated UI checks include a used invitation, a pending invitation
with a prior code, an accepted invitation followed by failed sign-in,
and a reset page opened without a recovery link. Use test doubles for
all identity, message and account services.
