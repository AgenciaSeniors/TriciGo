# Sharing a ride fare

The passenger app uses `FareSplitSheet` on the active ride. The web
tracking page uses `FareSplitCard` after the search stage. Incoming
requests appear in `SplitInviteCard` on mobile and `SplitInviteBanner`
on the web booking page. The feature follows ride state and payment.

## Invitations and settlement

`canInviteToSplit` in `packages/utils/src/fareSplit.ts` requires TriciCoin,
a requester riding along and a pre-pickup status. The requester looks
up a registered user by phone. Migration 00031 limits when a new
invitation can be inserted. The web tracking page also waits until
the ride leaves `searching`.

The server counts the requester and invitees, including pending ones,
when setting equal percentages (00613). It rounds down to two decimals
and only lowers earlier invitees' percentages. The requester covers
rounding and any freed share. For example, with three people the two
invitees each get 33.33%. If one declines, the other keeps 33.33%.
"Tu parte" on the requester's screens counts only accepted invitations,
as the charge does (`isChargedSplit`).

The invitee reads outstanding requests through `get_my_split_invites`
(00616). Unanswered requests expire when the ride ends. Declining
(00617) and withdrawing (00620) lock the ride. The requester can
withdraw even an accepted invitation before pickup if charging has
not begun. Reopen the sheet to refresh after a decline.

At settlement (00637), each wallet pays up to that person's share.
The driver collects the shortfall in cash. The requester covers the
tip. `completedSplitBreakdown` separates each person's cash portion
from the ride-wide total. `RideCompleteView` shows the requester's
share when the breakdown is ready.

For a local check, try a cash ride, a ride for someone else, a pending
invitation, an accepted invitation and a withdrawal after pickup.
Compare the estimate with `settledSplitFare` once payment has settled.
