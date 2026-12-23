# TG-334 One offline queue, and a final failure the person can see

Decision (Jira TG-334, comment 13097, 2026-12-19): keep one queue for offline actions and tell the
person when an action fails for good. The driver's trip steps keep their own storage (TG-96).
Reproduced bugs and first plan: #1826. This plan replaces it.

## Goal

A support ticket or a rating written without internet in either app is kept, sent once, for the
account that wrote it, and never disappears in silence.

## What changes

1. `packages/api/src/lib/offlineQueue.ts` stays as the only queue. The unused one in
   `packages/utils` and its hook go away. No version ever wrote to it.
2. No answer is not a rejection. `createTicket` and `submitReview` throw `NetworkError` or
   `SERVER_UNAVAILABLE`; the queue also knows the plain object supabase-js returns.
3. After three rejections the work stays as failed (`failedAt`, stored) until the person sends it
   again or discards it. `UnsentNotice` shows it inside both offline banners.
4. Work has an owner, read from its own params. It is sent and shown only for that account, with
   its session ready. Deleting the account deletes it from the phone.
5. No duplicates after a lost answer: the ticket id is chosen on the phone and the table's primary
   key does the rest (no migration). Ratings already had a unique key per ride and person.
6. Callers: Help and the rating of both apps, through `sendTicketOrQueue` and `sendReviewOrQueue`.
   The web does not use the queue and is not touched.

## Checked in production (read only, 2026-12-23)

`support_tickets.id` has a default and no column grants. The client guard trigger does not reset it
and the insert policy only checks `user_id = auth.uid()`, so a client can choose the id.

## Out of scope

- `ride.cancel`, `ride.complete` and `incident.sos` stay registered. No screen queues them.
- The peer dependency of `@tricigo/utils` on AsyncStorage has no user left. Removing it changes the
  lockfile, so it is left for a dependency change.

## Validation

`offlineDelivery.test.ts` runs the real queue, services and supabase-js over a fake network.
`unsentWork.screen.test.tsx` (one per app) mounts the real providers. Every rule above was broken on
purpose, one at a time, and a test went red for each.
