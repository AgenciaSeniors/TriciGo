# TG-354 | Deleting ride photos after two years

**Version 2, 25 December 2026.** It replaces the version of 19 December, which its
[review](../specs/2026-12-23-tg354-plan-review.md) blocked (R1). The earlier text is in the history of
this file. Nothing here is built: the owner's decision D32 asks for the legal answers first.

## Where it stands

- **Decided (Eduardo, 19 and 20 December):** two calendar years from the day the ride was created,
  29 February counts to 1 March, open cases and legal duties keep the photo, and the privacy policy
  names the photos.
- **Missing:** the [legal answers](2026-12-25-tg354-preguntas-legales.md).
- **No hurry.** Counted in production on 25 December 2026, read only, totals only:

| What | Count |
| --- | --- |
| Files in `delivery-photos` | 6, from 5 and 6 June 2026, before launch |
| ... whose ride still exists | **0** |
| Files in `dispute-evidence` | 0 |
| Links saved in deliveries | 4, all from tests, none points to a file of ours |
| Links saved in disputes, lost items and incidents | 0 |
| Versioning in both buckets | `DISABLED` |

So no real ride has a photo today, and the first one can only be due two years after somebody uploads
it. The six old files belong to test rides erased before launch. No version of this plan would delete
them by itself: they need one manual deletion, with the owner's approval.

## What gets deleted

| Photo | Where the file is | What is cleared in the row afterwards |
| --- | --- | --- |
| Pickup and delivery of a parcel | `delivery-photos/{ride}/…` | `pickup_photo_url`, `delivery_photo_url` to `NULL` |
| Evidence of either party in a dispute | `dispute-evidence/disputes/{ride}/{uploader}/…` | `evidence_urls`, `respondent_evidence_urls` to an empty list |
| Lost items | Nowhere: both forms send an empty list and no upload path exists | Nothing in this version |

**The list comes from the folders, not from the saved links.** A driver who takes a photo again, or a
dispute form that fails after uploading, leaves a file that no row mentions (R1). The server writes or
checks the ride id in the folder, so the folder is the reliable source. The saved links only serve to
keep a file, and to clear the row afterwards.

## When a ride's photos are due

Only when all of this is true. When something cannot be read or does not match, the photos stay.

1. The ride exists and `created_at < now() - interval '2 years 7 days'`. The week covers time zones and
   29 February (R15). Migration 00814 makes the server set `created_at`, so a client cannot age a ride.
2. It is `completed`, `canceled` or `disputed`, and it has a history of status changes. A closed ride
   without history waits for a person (20 of them on 24 December).
3. The text sweep (00792) already cleaned it: anonymous customer, no driver and `ANONYMIZED` in both
   addresses. The four together; deleting an account sets only the first.
4. It has no active hold in `ride_photo_holds`.
5. Nothing about it is open: dispute, lost item (`not_found` counts as open), incident, support ticket,
   or a driver cancellation under review.
6. Every link in its rows points to its own folder, and no other ride mentions that folder.

## What gets built, in one migration

- **`ride_photo_holds`**: `ride_id` (primary key), `reason`, `created_by`, `created_at`, `released_at`.
  RLS on, no policies, `GRANT` only to `service_role`. The text sweep reads it too, so that a held photo
  still says whose ride it was (R7, question 5).
- **`platform_config.ride_photo_retention_enabled`**, created as `false`. Any value that is not true is off.
- **`run_ride_photo_retention()`**, for its owner and `service_role` only. On each run it:
  1. clears the links of due rides that have no file left;
  2. stops and reports if versioning is on, or if more than 50 rides are due;
  3. asks the Storage API to delete, one request per ride and bucket, logged in `cron_http_calls`.

  With the switch off it only returns the counts, by reason. That is the dry run.
- **Two weekly jobs**: the run on Sundays at 05:00 UTC, one hour after the text sweep, and at 06:00 UTC an
  e-mail with counts only: asked, deleted, failed, kept by reason, and files without a ride. The usual
  watchdogs do not see a weekly job fail (R9).

No Edge Function, queue, claims or completion marker. After the text sweep a ride has no passenger and
no driver, so every writer already refuses to add a photo to it, except the reply to an old dispute (R4,
R6). Deleting the same file twice is harmless, and the next run asks again for whatever is still there.

**A 200 from Storage proves nothing.** The function checks that the row of the file is gone. If Storage
answers 500, the row can disappear while the file stays, and only Supabase support can remove it: that
answer is saved with the ride id (R8).

## Rehearsal

`supabase/tests/<number>/run.sh`, with the fourteen cases listed in the review. Then take each rule out,
one at a time, and check that a test fails. Before turning it on, one run against a local Supabase with
invented files, because plain PostgreSQL cannot test the real deletion.

## Order of work

1. **Now:** send the legal questions.
2. **With the answers:** correct this plan, get the opposite model to review it, and build the migration,
   switched off.
3. **After the merge:** read a few weekly e-mails of the dry run.
4. **Before the first photo is due:** publish the policy text, then turn the switch on. Two approvals.

If by then there are only a handful of photos, stop at step 3 and delete them by hand from the list. That
is the smallest option of all.

## Separate tasks this plan found

- A closed dispute can be reopened by a reply of the other party, even after the text sweep (R6).
- `delivery-photos` and `dispute-evidence` are public buckets: whoever has the address of a photo can see
  it until the file is deleted. Private buckets with signed links would close that.
- After restoring a backup: switch the job off, enter the holds again, and switch it on (R11).
