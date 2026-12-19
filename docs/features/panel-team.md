# Panel team membership and invitations

The registry groups the Team article under `panel/admin`. Only
`super_admin` can open `/equipo`. In `adminPanelAccess.ts`,
`canOpenPanelPath` checks `SUPER_ADMIN_ROUTES` before granting general
admin access. Middleware applies that check to the page. There is no
feature flag. The management RPCs independently require a super admin.

## Invitations and membership

The Team page calls `teamService.list()` for two separate lists.
A pending invitation can already be expired. An accepted invitation
belongs in the membership workflow. The page reloads the lists after
a successful action. Retry a failed list read before treating it as empty.

Migration 00661 defines the management RPCs. Creation requires an email
address and role. The name is optional. Migration 00668 adds operator to
the choices alongside super admin, admin and marketing. A successful
create or resend can return `email_queued: false`. The pending invitation
still exists. A queued email does not confirm delivery or acceptance.

Resending a pending invitation extends its expiry to seven days from
the resend and keeps the same link. It cannot correct the address or
role. Cancel an incorrect pending invitation before replacing it. The
invitee can use the matching Google account or an email code (00664).

## Limits on member changes

The page hides both actions on the current member's row. The role form
requires a different role. Both forms require at least five characters
after trimming the reason. The server protects the caller, system
accounts and the last active non-system super admin. A role change or
removal cancels outstanding invitations for the member's addresses and
records the action in `admin_actions`. Removal restores the driver role
for an approved or suspended driver profile and customer otherwise.

## Synthetic checks

Check all four roles against the route guard. Render a current member,
another member and an expired pending invitation. Confirm only the other
member has role and removal actions. Check that four characters keep both
confirmations disabled and that a valid reason alone cannot save an
unchanged role. Simulate an unqueued invitation and verify the warning
and copy option. Use local substitutes for all service and clipboard
calls. No live account, email or permission changes are needed.
