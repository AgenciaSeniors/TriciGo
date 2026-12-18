# TG-94: support tickets reach the team, and the answer reaches the person

Jira: TG-94. Migration: 00732. Rehearsal: `supabase/tests/00732/run.sh`.

## Problem (QA 2026-12-06)

1. A new ticket tells nobody: `support_tickets` only has validation triggers and the apps call
   nothing after `supportService.createTicket`. A ticket shows up only when someone opens the panel.
2. Support answers (`ops_reply_ticket`) and status changes (`ops_update_ticket`, both 00673) send no
   push: the person has to go back to Help to see whether anyone answered.
3. "Mis tickets" and the ticket detail keep the status they loaded: closed from the panel, the list
   still said "Abierto" after going back to the screen.
4. The form does not ask which ride the problem is about (`ride_id` exists, nobody sets it).
5. The simulator dropped part of the subject while typing. Only noted: to confirm on a phone.

## Design

### Server (00732)

- `_support_ticket_push(label, rpc, ticket, user_ids, title, body, category, data)`: one call to
  `send-push` through `cron_http_post`. Never fails its caller: no service key or any error is
  logged in `rpc_attempt_log` (`push_failed`, with the label). SECURITY DEFINER, no client grants.
- `_support_ticket_staff_alert()`: AFTER INSERT trigger on `support_tickets` (a new ticket, only when
  it is `open`: every ticket a client inserts is, by the 00653 guard; the missed-ride apology of 00681
  opens `waiting_user` tickets, up to 50 a minute, and must not alert anyone) and on
  `ticket_messages` (a message the ticket's owner wrote, `is_admin = false`). Pushes every active
  admin, super_admin and operator except the owner, label `support-ticket-staff-alert`, category
  `system`, `data.event = 'support_ticket_staff'` and `data.url` = the panel's support page with the
  ticket open. One push per person per minute (`check_rate_limit('support-ticket-staff:<user>', 1,
  60)`). Its own block: a failure is logged (`alert_failed`) and the insert goes on.
  `lock_timeout = 2s`, like `_sos_staff_alert` (00668), so a wait on the rate-limit row is an error
  the handler catches, never a statement timeout that cancels the insert. AFTER triggers: the
  BEFORE guards (`trg_support_tickets_client_guard`, `trg_support_tickets_client_update_guard`,
  `trg_ticket_messages_client_guard`) keep their order.
- `ops_reply_ticket` and `ops_update_ticket`: patched in place from the live bodies (md5 of 00673,
  `d20d1282…` and `3e0f20ff…`), one inserted block each, after their `admin_actions` row: a push to
  the ticket's owner, label `support-ticket-user-notice`, no category (send-push would overwrite
  `data.type`), `data = {type: 'support_ticket', ticket_id}`. Refusals, and a status that does not
  change, send nothing.
- Texts in Spanish with tú (the copy guard reads migrations).
- No new table: no GRANT needed.

### Apps

- `supportTicketRoute(data)` (`@tricigo/utils`): `data.type === 'support_ticket'` with a uuid
  `ticket_id` → `/profile/ticket-detail?ticketId=<id>`. Used by the push tap and the inbox tap of the
  rider and driver apps (the inbox row is `system`; only `data.type` tells it apart, like fleet).
- `supportPanelLink` also accepts `https://admin.tricigo.com/support?ticket=<uuid>` for
  `support_*` events, so staff tapping the alert open the ticket in the panel.
- Help ("Mis tickets") and the ticket detail refresh with `useRefreshOnFocus` (rider and driver).
- Point 4: in the ticket form, the last rides as chips ("¿Qué viaje? (opcional)") for the ride,
  payment and driver categories; the ticket keeps `ride_id`. The panel shows a link to the ride.

### Panel

- `/support?ticket=<id>` opens that ticket (read with `window.location`, like `/drivers?status=`).
- The ticket detail shows the ride it is about, with a link to `/rides/<id>`.

## Validation

- `supabase/tests/00732/run.sh none` → RED; `run.sh supabase/migrations/00732_*.sql` → GREEN
  (applied twice, a CRLF copy, negative proofs of the md5 guard and of the self-checks).
- Unit tests: `supportTicketRoute`, `supportPanelLink` (support page URL), help/ticket screen tests
  for the refresh on focus.
- `pnpm lint`, `pnpm check-types`, `pnpm test`.
- Cross-review with `cross-review-tricigo` if `pnpm review:areas` marks areas.

## Out of scope / noted

- The daily team digest (00656) is not applied in prod: tickets are not added to it.
- A user reply on a `waiting_user` ticket does not move it back to `in_progress`.
- Point 5 (subject text lost in the simulator): to check on a real phone.
- No team-wide or daily cap: one account can still cause 60 alerts an hour (as the SOS alert).
- Marketing answers tickets but is not among the alert recipients (the task asks for operators
  and admins).
