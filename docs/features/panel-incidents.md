# Reviewing incidents in the panel

The `/incidents` list starts on all statuses unless a recognized
`?status=` filter selects open, investigating or resolved cases. Pages
hold up to 20 rows. Changing tabs starts at the first page. The ride,
description and date columns require a wide viewport. The list provides
row actions. The separate `/incidents/[id]` detail opens by direct link,
including from a [safety alert](sos.md). Neither route has a feature switch.

## Access and transitions

Admins, super admins and operators have `detail.full` and `cases.act`.
Marketing uses `panel_incident_reports` (00663) through
`panelReadService`. It can read a related review when available. The
view omits evidence and resolution notes. Marketing has no incident
actions, even though it can [work tickets](panel-support.md).

The standard controls advance open cases to investigating and then
resolved. The list refetches after a decision, so the case can leave
the active filter. Migration 00673 binds `ops_update_incident` to the
expected status. It rejects actions by the reporter, reported party or
a participant in the ride. A stale case needs another review.

## Reported reviews

For an open or investigating `review_abuse` case with a loaded review,
the detail offers a separate decision. Hiding a visible review resolves
the incident and changes visibility in the same transaction. The server
also checks that the caller is neither reviewer nor reviewee. Keeping
the review dismisses the report without changing visibility. A standard
resolution alone leaves visibility unchanged. Dismissed cases appear in
the unfiltered list and have no dedicated tab.

Use synthetic fixtures for each role. Compare a visible, hidden and
unavailable review, a stale transition and a missing detail. Mock every
decision and leave live records untouched.
