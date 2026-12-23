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

## After the first review (#2033) and the emulator

1. **The account is looked at after the wait for the session** (B3), and again after a rejection.
2. **Deleting the account also cancels what is still out** (B2). The queue keeps the ids deleted in
   this run and stores nothing for them. The id is read before asking for the deletion, because the
   session can end before the answer.
3. **A write the phone refuses is not taken as done** (B4). The queue saves again on its tick. For a
   deleted account it removes the whole queue when nothing else is in it. If another account has work
   there, it leaves a note with the ids to drop at the next start. What is left: a phone that refuses
   every write, has work of two accounts, and is restarted before it takes one. That ticket stays
   stored, but it is never sent or shown. Removing the queue there would lose the other person's work.
4. **Reading back a saved ticket or rating is classified like the insert** (R1). The rating was not in
   the review and had the same problem.
5. **30 seconds between attempts** without a connection, not 5. See `setOnlineStatus`.
6. **Help keeps its page** when a ticket is queued, and lists it when it goes out.

## The notice: options and look

| Option | Why not, or why |
|---|---|
| A toast | Gone after a few seconds, and missed with the app closed. The decision asks that the person knows |
| A list in the profile | Nobody opens it without a reason. It needs a new screen and a badge |
| A dialog | Stops whatever the person is doing, a trip included, for something that can wait |
| **A notice that stays at the top** | Seen on any screen, also after a restart. Two rows, and it goes away with one tap |

It takes the surface of the brand toasts and the arrival banner (TG-103): Trici Black with a Go
Orange bar and icon, the same in light and dark. The person just saw that surface in "Ticket
guardado". The first version copied the yellow strip of "Sin conexión", which is the old look: #1952
and #1988 move that strip to the brand colors too.

- Title 18.9:1, "Descartar" 14.9:1, "Reintentar" 5.7:1. Both buttons are 44 dp high.
- "Reintentar" is orange and bold, "Descartar" is quiet: sending again is what most people want.
- Behind the phone's clock: the paper of the theme in the rider app. In the driver app each screen
  picks the ink of the clock, so it is a gray that reads with black and white (as in #1988).
- It never repeats what the person wrote: the notice is on every screen, and others may see it.

Pictures: `docs/qa/tg334/`. The real Help page and notice drawn in Chromium over a made-up server.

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
