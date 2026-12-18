# TG-174 — Keep audience fields out of announcement edits

Status: proposed, pending independent access review. No permission, storage,
notification or application changes in this branch.

## Before implementation

1. Reproduce the title-only edit with the actual form and a synthetic HTTP
   backend. Model an unchanged audience, a city reassigned while the editor is
   open, a global announcement narrowed to a city and a global control.
2. Compare the captured request with an isolated call to the existing partial
   update method. Verify the target row and distinguish an absent property
   from an explicit null. Do not change the page for this experiment.
3. Check the insert contract, active switch and separate notification timestamp
   write. Record the implementation steps, acceptance criteria and evidence for
   a reviewer. Stop before implementation while access review is unavailable.

## Evidence at 97b084b7

The operator cannot select a city in the editor. Nevertheless, the shared
payload in `apps/admin/src/app/announcements/page.tsx` (lines 134–160)
contains `city_id: null`. Both insert and update receive it. The update in
`packages/api/src/services/announcement.service.ts` forwards a partial object
and restricts the write by id. The rider home calls `getActive(null, 6)`,
which selects rows where the city is null. Clearing a city can therefore
make an active card eligible for the global feed. This test made no claim
about an actual impression, publication or push.

### Reproduce offline

Follow the [title-only reproduction in #1556](https://github.com/AgenciaSeniors/TriciGo/blob/f6a7213608cf678bda6dfcda055bb97b5f5121a3/docs/superpowers/plans/2026-12-18-tg15-content-editor-qa.md).
Use an inactive row with id `ad`, no notification, an empty time window and
the initial city from the first column. Capture the only PATCH. Require
`/rest/v1/home_announcements?id=eq.ad` and the new title. To model a concurrent
edit, apply the captured payload to a row with the second column's city,
then assert that the result keeps that city. Only the payload was observed.
The concurrent state is a local model, with no live database writes.

| City at open | City before save | City after applying captured PATCH | Expected |
| --- | --- | --- | --- |
| A | A | null | A |
| A | B | null | B |
| null | B | null | B |
| null | null | null | null |

Three preservation checks failed. The global control passed despite sending a
redundant null. A fifth test called `announcementService.update('ad', { title_es: 'Después' })`
in isolation. It recorded one PATCH to the same id with exactly that title
field. The existing service can already transmit an edit that omits the city.

## Proposed change after review

1. Add the four cases above to the announcement editor screen tests. Assert
   the PATCH has **no** `city_id` key even when both states are global. Also
   require an unchanged notification timestamp and no broadcast request.
2. Remove the city from the shared editable object. Supply `city_id: null`
   alongside `notified_at: null` only on creation. Copying the old city from
   the form or a list snapshot would still overwrite a concurrent change.
3. Keep the service's partial-update API, active toggle, publish confirmation
   and separate timestamp patch intact. Do not add a targeting UI or change
   push audiences. A local preview based on the old row is not authoritative
   for deciding recipients. No migration or historical data rewrite.
4. Cover global creation, unchanged title validation and time conversion,
   a rejected edit and retry, and the independent activation action. Rerun
   the mass-send controls and the admin suite. In an authorized test
   environment use an inactive fixture, verify the stored city after a reload
   and confirm that opening and canceling the editor has no effect. Check all
   permitted panel roles without delivering a notification.

## Review boundary

The route imports the notification service. The access checklist applies to
the proposed edit. The independent runner is unavailable in this environment.
Review the plan first and review the implementation separately. No grant, RLS,
role, RPC or push-delivery change is proposed. The content editor in #1556
is test coverage and can be used once available on the implementation base.

The unchanged mass-send screen suite passed all 35 tests on the same
runtime. It exercises the confirmation path with fake HTTP. It does not
validate a city change or the audience of an actual broadcast.
