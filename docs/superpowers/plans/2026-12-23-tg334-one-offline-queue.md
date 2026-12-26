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

## After the review of 0604addfd (offline-one-queue-v5): one entry for each piece of work

Three findings had one cause. The queue was a single list, read whole and written back whole:

- **B1.** A failed read was taken as an empty list, and the next save wrote that over the tickets.
- **B2.** With two changes at once, the write of the second also stored the state the first was about
  to undo.
- **B3.** A rating was replaced by ride alone, so the rating of another account went away.

Now each piece of work has its own key, `@tricigo/offline-queue:<account>:<action>:<ride or id>`:

- Nothing is read and written back. A failed read hides work until the next tick (30 s) and loses
  nothing, and new work is stored meanwhile.
- The change goes to the phone first and to what the app shows after. Changes of one entry go one at
  a time; different entries do not wait for each other.
- The account is part of the key. A rating written again after a final failure goes over it in a
  single write, so the phone has one or the other.
- A full phone can still remove an entry, so deleting an account no longer needs room. If the phone
  removes nothing either, a note for each account (`@tricigo/offline-queue-cleanup:<account>`) is
  worked off at the next start. This replaces point 3 of the section above, with what was left there.
- **The old list** is moved entry by entry and removed only at the end. Cut halfway, the next load
  starts again and leaves alone every key already there. On a full phone the old list waits for room: it is not
  shown or sent meanwhile, and not lost.
- **The driver's storage** (`driverQueueStorage.ts`) keeps guarding the old payments in that list. It
  no longer writes when it only reads, which is what failed on a full phone. As before, each new
  piece of work that is stored tries again what the start could not convert, and takes the place of
  a list that cannot be read, so trips can close.

A random model (work written, sent, rejected, discarded, accounts deleted, restarts, with 5 to 40 %
of the storage calls failing) ran 28,000 times without losing, repeating or mixing any work.

**R1.** Several notices scroll inside 40 % of the screen (at least 160, room for a whole one). Twelve
on a 360 × 600 screen take 240: `docs/qa/tg334/many.png`, with normal letter and at 200 %.

## After the review of 73fe5ece6 (offline-one-queue-v6): the first rating counts

Half of its findings came from one rule: a new rating replaced the one that waited. With a connection
a rating that was sent is not changed. Now it is the same without one (decided on the PR, 2026-12-24):

- **One per account and ride, the first one** (B1, B2, R2). While it waits or is on its way, every
  screen that rates says "Ya calificaste este viaje" and offers no other (`useKeptReview`). Only one
  that failed for good can be written again, and that one takes the place of the failed one and of its
  notice. What is lost: a rating kept on the phone can no longer be changed before it goes out.
- **The marks (`null`) and their cleaning are gone.** Nothing of the old list is seen, or sent, until all
  of it has moved, so moving it again cannot bring back what somebody sent or discarded.
- **One way out** (B3): `send()` asks for the session of whoever the work belongs to, for the first
  request and for every one after it.
- **Help opened without a connection** (B4) keeps the form and the questions. The error is where the
  list goes, in both apps. The driver's one said "No tienes tickets de soporte".
- **The last attempt is stored as failed before it goes out** (B5). If the phone takes no more writes,
  the next start does not send it again by itself. If it does not take that one either, the attempt
  waits for the phone.
- **A ticket kept by an earlier version without an id** gets one, stored before its next request (R1).
- **What the server will never take is said on the spot** (R3): both actions run their schema before
  anything is kept, and the driver's comment stops at 1,000 characters, as the rider's.
- **Each notice says when it was written** (R4).

The random model was written again for this design: 24,000 runs, and it goes red when the session is not
checked or when work is taken as kept without being stored. A deletion cut by a restart while the phone
refuses every write can still leave that account's work on the phone, never sent or shown.

## Before the next round (2026-12-24): four reviewers, one of them only to break it

- **It is stored before its first request** (P1). Closing the app while the request was out lost what
  was written, and nobody said so. The first request and the later ones now go out from the same entry;
  the queue leaves alone what its own screen is sending. If the server rejects it, the screen still has
  the text, so the entry goes away, and a failed rating it was replacing comes back with its notice.
- **One request that gets no answer is not the app without a connection** (P1). `getOnlineStatus()` says
  what the device reports. Before, one unanswered ticket put both apps "offline" for up to 30 s.
- **"The server could not run this one" lets the rest go out** (P1). It waits for the next tick. Also for
  a time limit in the database (57014), a restart (57P) and no resources (53): none is a rejection.
- **The first rating counts, also when the phone cannot be read** (P2). The queue asks for that one entry;
  if it does not answer, the new rating is sent, and it is not written over what may be there.
- **The stars do not come back** when the rating that waited goes out with that screen open (P2).
- **A storage that never answers** counts as failed after 10 s (P2). It stopped everything behind it.
- **Deleting the account** clears the phone also when the answer to the deletion was lost: GoTrue says
  that the account is gone (P2). It is the same `accountDeletion.ts` as in #2104.
- An expired token (PGRST301, 303) is not a rejection. A rating that arrives while the first is on its way
  counts only if that one was rejected. The notes of deleted accounts are read apart from the old list.
  `ride.complete` had no caller left, so it is not registered.

Left as they are:

- The last attempt reached the server and the app closed before the answer: the notice says "No pudimos
  enviar". "Reintentar" is harmless, because the server has it already.
- The deletion answer was lost with no connection at all, or the account was deleted from another device:
  the text stays on that phone, never sent or shown.

The random model now closes the app in the middle of requests and has a server that is busy. 27,000
runs passed.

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

- `ride.cancel` and `incident.sos` stay registered. No screen queues them.
- The peer dependency of `@tricigo/utils` on AsyncStorage has no user left. Removing it changes the
  lockfile, so it is left for a dependency change.

## Validation

`offlineDelivery.test.ts` runs the real queue, services and supabase-js over a fake network.
`unsentWork.screen.test.tsx` (one per app) mounts the real providers. Every rule above was broken on
purpose, one at a time, and a test went red for each.
