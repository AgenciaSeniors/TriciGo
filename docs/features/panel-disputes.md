# Handling ride disputes in the panel

The `/disputes` queue starts on open disputes and fetches up to 100
matching rows, newest first. The [rider entry switch](disputes.md)
does not gate this page. Marketing reads `panel_ride_disputes` (00663).
It can see both statements when available and the resolution text on
a resolved case. Evidence, internal notes and refund amounts are outside
that view.

## Working a case

Admins, super admins and operators have `detail.full` and `cases.act`.
Migration 00673 checks the staff role, participation in the case and the
expected status for case operations. Taking an unassigned dispute moves
it under review. The server refuses to take an escalated case even if
the page offers the button. Internal notes and resolution notes are
separate. Denial and warning use `ops_resolve_dispute_without_refund`,
require at least three trimmed characters of explanation and set the
status to `resolved_driver`. They send no amount.

## A proposal and a payment are separate actions

The form resets to a full refund with an empty amount on selection.
The client parses whole numbers. An operator can propose a refund or
credit through `ops_escalate_dispute`. The server requires a positive
integer within the final fare and a trimmed reason of 5 to 1,000
characters. Only one pending proposal is allowed. The case moves to
escalated. The operator may still see the form while a proposal is
pending.

Only admins and super admins have `money.act`. Paying a proposal calls
`admin_refund_escalated_dispute` with its ID and displayed amount. A
changed amount or a proposal no longer pending must be checked again.
Both this route and the separate admin resolution form use
`process_dispute_refund`. A proposed amount alone proves no payment.

For local checks, compare open, escalated and resolved cases in all
four roles. Mock both reads and writes. Check the disabled submit button
before entering resolution notes and the absence of payment controls
for operators. Stop before any live action or notification.
