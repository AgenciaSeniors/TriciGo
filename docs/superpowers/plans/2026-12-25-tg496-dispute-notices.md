# TG-496: tell the other party and the team when somebody opens a dispute

**Goal:** a dispute (`ride_disputes`) reaches the person it is about and the team on duty when it is opened, instead of waiting for someone to look.

## What happens today

- Nothing is sent. `ride_disputes` has only guard triggers. The driver finds a dispute by opening that ride's page; the team by opening `/disputes`.
- The home and the bell of the panel count incidents, tickets, drivers, vehicles, businesses and places, not disputes.
- Read from production (read-only, 2026-12-25): no dispute exists yet, and `formal_disputes_enabled` is `true`.
- Only the passenger has a screen to open one. A driver can open one through the API (RLS allows the ride's two parties), so the server covers both sides.

## Decisions (Eduardo, 2026-12-25)

| Who | What | Where it opens |
|---|---|---|
| The other party (`respondent_id`) | One push with the reason chosen, never what the opener typed | Driver app: the screen to answer. Rider app and web: the ride |
| Admins, super admins and operators, except a party of the ride | One push, `[Prueba]` when a test account is involved | The panel, on that dispute |
| The panel | Open disputes in the home and the bell; a dash when the count fails | `/disputes?status=open` |

- A test account never tells a real one, and the opposite. Two test accounts do tell each other, for test rounds.
- A notice that fails never stops the dispute. It leaves `rpc_attempt_log` (`_ride_dispute_opened`, `alert_failed` or `push_failed`).

## Choices made here

- **Reuses `_support_ticket_push` (00732)** instead of a third copy: it goes through `cron_http_post`, so `check_cron_http_failures` sees a rejected push. Labels: `ride-dispute-respondent-notice` and `ride-dispute-staff-alert`.
- **The reason is translated from a fixed list.** The column has no CHECK, and a client writes it; anything else reads "Otro".
- **Limits by opener:** one push to the team per minute (as the tickets), ten to the other party per hour. The panel counts every dispute.
- **The count reads `panel_ride_disputes`**, which every role that opens `/disputes` can read. Test accounts are counted, because the list shows them too.
- **The link opens one dispute** (`/disputes?dispute=<id>`) even when its status changed and no tab of the first page lists it. A choice made by hand while it loads wins.
- **The answer screen closes itself** when the dispute was already answered or decided: a saved notice can be opened weeks later.
- **The answer screen needs the dispute:** when it could not be read it offers to try again, and when it is not of this account (a shared phone) it says so. Before, both showed an empty form, and an answer sent from it replaced the earlier one or went nowhere.
- **A wait costs one second, four at most.** The function can wait for the limiter and the log, for each notice. With two seconds each they reached the 8 s of a statement, and the dispute was lost.
- **The rider app and the web have no screen where a passenger answers a dispute.** The notice opens the ride. Today no driver screen opens a dispute, so nobody meets this yet.

## Out of scope, found on the way

- `tg_ride_disputes_protect_columns` lets the respondent write his answer again after the dispute was resolved, and that write moves the dispute back to `under_review`. The new screen avoids it; the server should refuse it.
- `apps/driver/app/trip/[id].tsx` shows the raw code of the reason (`wrong_fare`).
- A panel link loses its query when the person has to sign in first (`apps/admin/src/middleware.ts` keeps only the path); the ticket link of 00732 has the same limit.
- Both parties of a dispute can read `admin_notes` through the API (`dispute_select` covers the whole row).
- The dispute card of the rider's ride says "Tu disputa" also when the driver opened it.

## Rehearsal and tests

- `supabase/tests/00856/run.sh none` fails; with the migration, applied twice and from a CRLF copy, it passes. It loads the live bodies that 00732 rehearses, and 00732 itself. A second session holds the limiter, and then the limiter and the log: the dispute is created both times.
- Screen tests: the push and the saved notice in the driver and rider apps and the web; the answer screen; the count, the dash and the link in the panel.

## Order

1. Apply 00856. Installed apps ignore a tap on the new push (it opens the app), and nothing else changes for them.
2. Merge: the web and the panel deploy. Before it, the team's link opens `/disputes` without selecting the dispute.
3. The apps carry it from 2.0.0.
