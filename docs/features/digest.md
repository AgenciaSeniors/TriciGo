# Team daily digest

Migration 00656 adds the daily metrics, recipients, dispatch, run log
and opt-outs. With `team_digest_enabled` on, the hourly dispatcher
checks at 07:05 and 08:05 Cuba time. An existing claim prevents a
second normal send for the same day. A nonempty `team_digest_preview_to`
restricts delivery to one eligible account ID. An invalid ID can leave
the list empty. A preview counts toward that day's run.

## Audience and interpretation

`team_digest_recipients` filters active panel accounts through
`mailable_user_emails` (00635), removes the platform account and
honors opt-outs. Migration 00668 adds operators to the initial list.
`team_daily_digest.ts` renders these variants in Spanish.

| Panel role | Ride and marketing figures | Pending work | Money |
| --- | --- | --- | --- |
| Admin and super admin | Yes | Yes | Yes |
| Operator | Yes | Yes | No |
| Marketing | Yes | No | No |

The reporting day is the previous Cuban calendar day (00670).
Comparisons use that day's predecessor and the same weekday one week
earlier. A zero comparison base yields an em dash. Pending work is a
snapshot at generation time.

## Controls

`adminPanelAccess.ts` lets administrators open platform configuration.
Only a super admin can save those settings or open `/equipo` (00661).
Its digest column is hidden below the large breakpoint. Check eligibility
separately from delivery or a preview restriction.

The email links to `/resumen-diario/baja`. Opening the page alone
does not opt anyone out. It reads and clears the link fragment and
keeps the signed data in memory. A button submits the choice to
`team-digest-unsubscribe`. The successful opt-out view offers opt-in.
A refresh can lose the link data. Reopen the original email privately.

For a local check, stub the recipient list and delivery calls. Compare
the three layouts, zero totals, duplicate claims, an invalid link and
a rate-limited response. Never put a real link or address in fixtures.
