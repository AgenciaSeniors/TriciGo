# Reading gift history in the panel

The People menu links to `/wallet/gifts`. Admins and super admins can
open it. Marketing has no wallet route. The operator can open the wallet
but the route guard explicitly excludes gifts. No feature flag applies.

## Rows and counts

`usePanelList` calls `adminService.getGiftsPage` and `getGiftsTotal`.
Both use `giftsQuery` on `wallet_transfers`. All includes transfers.
The gifts tab selects rows of kind `gift` without `reversed_at`. The
reversed tab includes rows with `reversed_at` and rows of kind
`gift_reversal`. The status badge depends only on `reversed_at`.
A dash is therefore possible even on a reversal row.

The global cards use `get_gift_stats` (00346), independently of the
selected tab and page. Total and seven-day counts include original gifts
later reversed. The seven-day window uses creation time. Active volume
sums only gifts without a reversal mark. The reversed card counts rows
with a reversal mark. A missing summary is distinct from a zero value.

## Read-only check

Use a synthetic original gift marked as reversed, a matching
`gift_reversal` with the parties swapped and a separate active gift.
The expected counts are three rows under All, one under Gifts and two
under Reversed. The cards show two total gifts and one reversal. Only
the active gift contributes to volume. This follows the compensating
row and original update in 00468. Dates display in Cuban time.

The list and summary are sufficient for this check. Do not invoke the
send, reverse, freeze or unfreeze actions. If the separate lookup of
frozen wallets fails, both freeze and unfreeze may be visible. The
available actions alone cannot establish a sender's wallet state.
