# TG-32 · City scope in the announcement editor

## Goal

Give administrators and marketing staff a way to decide whether to
create, edit or notify when a message concerns one city. The feature
note still describes the edit before #1648. The form offers no city
selector, so the current advice to check the city there cannot work.

## Scope and evidence

1. Compare the create and update payloads in
   `apps/admin/src/app/announcements/page.tsx` with
   `packages/api/src/services/announcement.service.ts`. Trace the separate
   broadcast through `packages/api/src/services/notification.service.ts`.
2. Check the current feature note and all six Publicaciones guides for
   creation scope, edits, verification limits and the local broadcast
   warning. Record the missing guidance before revising them.
3. Update only those seven documents. Keep the separate blog and legal
   instructions intact. An edit cannot recover a previously lost city.
   Leave historical investigation to the owner of TG-174.
4. Repeat the checks and compare both roles across Spanish, English
   and Portuguese. In `apps/admin`, run
   `vitest run --maxWorkers=1 announcementCityEdit massSends` with
   synthetic data, including a changed city during editing and a failed
   save followed by a retry. Run the documentation inventory and
   locale checks. No live campaigns, account changes or notifications.
