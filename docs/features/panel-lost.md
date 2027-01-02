# Handling lost item reports in the panel

The `/lost-found` queue starts on reported items. It requests the newest
100 matching rows, including when the filter is set to all. The count
is the number loaded. The [rider submission switch](lost-items.md) does
not gate this queue.

Admins, super admins and operators have `detail.full` and `cases.act`.
Marketing reads `panel_lost_items` (00663) without internal notes, return
location or handoff notes. An agreed or completed return can still show
a positive fee in CUP. The delivery card needs at least one visible
detail. A missing response differs from an explicit negative answer.

## Notes, closure and return

The driver records the return (00653). Staff can save internal notes or
close a report through `caseOpsService` and `ops_update_lost_item` (00673).
The server checks the role, rejects actions on the caller's own case and
checks the expected status. Notes can still be saved on a returned or
closed item. Saving blank notes clears them. Closing with blank notes
preserves the previous notes. Closure records the staff action and never
marks the item returned or charges a fee. A status change elsewhere
requires reopening the current record.

Check each role against reported, arranged, returned and closed items.
Include no photos, an unanswered request, a negative answer and an
arrangement with only a fee. A close control should disappear for both
terminal states. Use synthetic records and leave actions unsubmitted.
