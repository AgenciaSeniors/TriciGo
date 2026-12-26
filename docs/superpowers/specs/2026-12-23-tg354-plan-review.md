# TG-354 | Review of the ride photo retention plan

**Independent review, 23 December 2026.** Codex wrote the plan, Claude reviewed it.

- Plan: `docs/superpowers/plans/2026-12-19-tg354-ride-photo-retention.md` at `dea70d1a` (PR #1798).
- Wording draft: `docs/superpowers/plans/2026-12-19-tg354-privacy-copy.md` at `d2336452` (PR #1823).
- Checked against `master` at `3723fd95`.
- **Updated on 24 December 2026:** R2 is solved for new rides by migration 00814 (PR #2099).
- **Updated on 25 December 2026:** the count of files of R12 is done. None of the six files belongs to a
  ride that exists. The plan was rewritten with this review; this document describes the version at
  `dea70d1a`.

No production Storage bucket or file was read, and nothing was changed. The only production read is
one count of rides, run on 24 December with the product owner's permission (R2). Every test below
used invented data on a throwaway local PostgreSQL and a throwaway local Storage server.

## Verdict

**BLOCKED**, because of R1 (P1), which has to be fixed in the plan before anyone writes code.
Nothing is urgent: no photo is due before 2028.

- **Good to keep:** the scope, the two-calendar-year rule, the list of closed statuses, the
  "keep it when in doubt" rule, and leaving migration 00792 alone. Every fact the plan states
  about the current code was confirmed.
- **R1 (P1):** the plan finds files through the links stored in the database. Files that no link
  points at would never be deleted, and the apps create such files in normal use.
- **R2 (was P1, now P2):** the age rule depends on the ride's creation date. Since 00814 the server
  sets it for every ride a client creates. Rides from before that still need one check.
- **Too big:** the queue, claims, generations and quarantine solve a race that the text sweep
  already closes. A smaller design gives the same protection (see "The smallest first version").

R1 is a change of a few lines in the plan. With it, and constraints 2, 4, 5 and 6
replaced by the smaller design, this review would approve it.

## Findings

Severity follows `docs/review/README.md`: P1 must be fixed first, P2 should be, P3 is minor.

### R1 (P1): photos that no link points at are never deleted

The plan starts from the stored links and says "Never derive a removal list by scanning a folder".
These files have no link:

| How it happens | Evidence |
| --- | --- |
| The driver retakes a photo, or retries after a lost answer | `upload-delivery-photo/index.ts:190` gives each attempt its own name. `record_delivery_photo` (00720) replaces the link. Nothing deletes the earlier file. |
| The dispute form fails after uploading | Rider app `ride/dispute/[rideId].tsx:138` and web `rides/[id]/dispute/page.tsx:241` upload first and insert the dispute after. A new try uploads again with new names. |
| A refused upload could not be cleaned up | `upload-delivery-photo/index.ts:216` only logs it. |
| The ride row no longer exists | See R12. |

The proposed policy text says "eliminamos cada foto", so this would make it false.

The folder is also the better source. The server writes or checks the ride id in the path
(`upload-delivery-photo/index.ts:191`, `storage-upload/index.ts:272`). The dispute and lost item
links are plain text sent by the app, and the server does not check them.

**Change:** build the list from `storage.objects`, taking the ride id from the folder
(`{ride}/…` in `delivery-photos`, `disputes/{ride}/…` in `dispute-evidence`). Use the stored links
only to keep a file (another ride mentions it, or a link points somewhere unknown) and to clear
the row afterwards. A file whose folder names no existing ride is counted, never deleted.

### R2 (P2, was P1): the ride's creation date, now set by the server

Constraint 1 measures age from `rides.created_at`. When this review was written, a ride inserted by
a client could carry its own date, so a recent ride could look old and lose its photos early.
Migration 00814 (TG-468, PR #2099) closed that. Its PR says it was applied in production on 23
December. Checked here: its rehearsal fails without the migration (11 checks) and passes with it,
and the case found in this review now saves the server's time.

00814 does not touch the rides that already existed, so an old wrong date would still be there.

The second query of the appendix was run in production on 24 December: **no closed ride is dated
more than a month before its first status change.** 20 closed rides have no history, so this query
cannot say whether their dates are right.

**Change:** cite 00814 as a precondition. A ride without history keeps its photos until someone
reviews it. Run the query again before the first deletion.

### R3 (P2): the owner check would quarantine photos forever

Constraint 4 asks for "trusted provenance for the owner and the generation". The dispute path
contains the uploader's id. Deleting an account moves `opened_by` and `respondent_id` to the
anonymous user (00496, 00657), and the text sweep unlinks the ride. After that the uploader in the
path matches nobody, so the photos of people who deleted their account would be the ones kept.

**Change:** check the ride id only. Drop the owner and generation checks. File names are never
reused (R1), so there is no "same path, newer file" to tell apart.

### R4 (P2): the race the queue protects against is already closed

Constraint 5 blocks the rollout until every writer honors a shared claim. After the text sweep a
ride has no passenger and no driver, so the existing checks already refuse them all:

| Writer | After the sweep |
| --- | --- |
| `upload-delivery-photo` and `record_delivery_photo` | Refused: the caller must be the ride's driver |
| `storage-upload`, bucket `dispute-evidence` | Refused: the caller must be a party to the ride |
| Direct Storage policies (00380, 00385) | Refused: same condition |
| New dispute, lost item, incident or ticket about the ride (00038, 00653) | Refused: same condition |
| Edits to `delivery_details` or `lost_items` (00653, 00655) | Refused, or limited to fields that add no file |
| The respondent's reply to an existing dispute | **Still allowed.** See R6 |
| Admins and the service role | Still allowed. Our own staff |

Repeated and simultaneous deletes are harmless. On a real Storage server, three deletes of the same
six files at once all answered 200, and each file was deleted once.

**Change:** replace constraints 5 and 6 with the smaller design. State the cut-off in one line: a
hold or a reopened case counts if it is saved before the weekly run starts.

### R5 (P2): the proof that a ride was swept is already in the row

Constraint 2 asks for a completion marker and a verified backfill. The sweep sets the anonymous
customer, no driver and `ANONYMIZED` in both addresses in a single UPDATE. Those four values
together are the proof. One of them alone is not, as the plan says: deleting an account also sets
the anonymous customer.

**Change:** drop the marker and the backfill. Require the four values.

### R6 (P2): a closed dispute can be reopened by a reply, also after the sweep

`tg_ride_disputes_protect_columns` (00400) lets the respondent set `under_review` whatever the
current status is. Tested on a swept ride: a `resolved_rider` dispute went back to `under_review`
and took new links. Its text was already gone. The plan's reopening cases do not name this path.

**Change:** name it. The photos that are left are kept from that moment. Add it to the rehearsal,
and open a separate ticket so that a closed dispute refuses a reply.

### R7 (P2): a legal hold that only covers photos keeps a photo without its story

The text sweep knows nothing about holds, and it cleans the ride itself even with an open case.
In the 00792 rehearsal data, ride 7 has an `open` dispute: the sweep left its passenger, driver and
addresses blank. From 730 days on, a held photo no longer says whose ride it was.

**Change:** one hold table, read by both sweeps. If legal answers that the photo alone is enough
(question 5), write that down in the plan.

### R8 (P2): what Storage really does on a delete

Tested on `supabase/storage-api` v1.112.41 with a file backend:

| Case | Answer | Row | File |
| --- | --- | --- | --- |
| Normal delete, plus a name that never existed | 200, lists the deleted one | Gone | Gone |
| Same call again | `200 []` | | |
| Caller without permission | `200 []` | Kept | Kept |
| Storage cannot delete the bytes | **500** | **Gone** | **Still there** |
| Retry after that 500 | `200 []` | Gone | Still there |
| Delete with SQL | Refused by Storage's own trigger | Kept | Kept |

- A 200 proves nothing. Check that the row is gone.
- Constraint 6 waits for an "authoritative confirmation of absence" before a retry. For the 500
  case there is none: the public link stops working, but the file is stranded and only Supabase
  support can remove it. That 500 is the only trace.
- With object versioning on, a delete keeps the old version (Supabase docs, not tested: the local
  server ignored the setting).

**Change:** save every answer that is not 2xx and report it. Refuse to run unless
`storage.buckets.versioning_status` is `DISABLED` for both buckets.

### R9 (P2): a failure of a weekly job would not reach anyone

The plan relies on `cron_http_post`. Its watchdog needs two failures within 90 minutes (00509), which
a weekly job never reaches. The one for SQL jobs looks at 14 days and needs every run in them to
fail (00596), so it would speak up after two bad weeks.

**Change:** the job sends its own short report by e-mail whenever it deletes something, fails, or
leaves due files behind.

### R10 (P2): deleting an account leaves the photos, and the text does not say so

The current text (00788) says that when you delete your account "borramos los documentos que
subiste". The deletion removes the avatar and the driver's documents only
(`_shared/account-storage-cleanup.ts`). Dispute and delivery photos stay. The new paragraph in
PR #1823 does not mention it.

**Change:** ask legal (question 6), then add one sentence to the paragraph.

### R11 (P3): copies the plan does not mention

| Copy | What happens |
| --- | --- |
| Database backups | Hold links, not files. A restore does not bring a deleted photo back (Supabase docs), but it brings back old rows and **loses any hold recorded after the backup**. |
| Storage CDN and browsers | Up to 60 seconds at the CDN, then about an hour in a browser that already showed it (docs). |
| Delivery receipt e-mail | Has a button with the link, not the image. The link stops working. |
| Thumbnails | None stored. Web and panel show the photo with a plain `<img>`, not the Next image cache. |
| Phones of the driver and the passenger | Outside our control. |

**Change:** add one runbook line: after a restore, switch the job off, enter the holds again, then
switch it on.

### R12 (P3): are the six photos six files or six links?

`CLAUDE.md` counted six files in `delivery-photos` in October, the last one from June 2026. The
database was wiped before launch on 7 June 2026. Some of those files may belong to rides that no
longer exist, and then no version of this plan deletes them by itself.

**Change:** before building, someone authorized runs the count in the appendix. It returns totals
only.

### R13 (P3): fields that no app fills

- **Lost items:** both forms send an empty list, there is no bucket, and the upload function has
  no path for them.
- **Respondent's dispute photos:** the driver app always sends an empty list
  (`trip/dispute-respond/[disputeId].tsx:62`).
- **Incident reports:** `evidence_urls` exists and the panel shows it, but no app uploads to it.

**Change:** no code for lost items in the first version. A lost item link that points outside the
ride's folder keeps that ride's photos and shows up in the report.

### R14 (P3): a driver cancellation under review is also an open case

00792 treats it as open. The plan's constraint 3 does not list it. Also, a lost item marked
`not_found` stays open until someone closes it, so its ride's photos stay for as long as that takes.

**Change:** add `driver_cancellations` under review to constraint 3, and count the rides kept by
old open cases in the report.

### R15 (P3): the calendar needs one comparison, not a special case

`created_at < now() - interval '2 years 7 days'` gives the decided rule, 29 February included.
Tested on 263,019 combinations of hour and time zone (Havana, UTC, Bucharest) and on the 146,097
dates of a full cycle: never due within five days after the anniversary, always due by the ninth.
The week of margin also removes the time zone question.

**Change:** use this comparison. Keep the plan's script as the explanation.

## The smallest first version

### Compared with the plan

| | Plan | Smallest version |
| --- | --- | --- |
| Where the list comes from | Links in three tables | Files in the two buckets, by ride folder |
| New tables | Queue with claims and states, hold register, sweep marker with backfill | One: `ride_photo_holds` |
| Edge Function | Worker | None. The SQL function calls the Storage API |
| Retry after a failure | Reconcile claim and generation | The next run lists what is still there |
| Two runs at once | Exclusive claims | Harmless (tested) |
| Unclear files | Quarantine to reconcile by hand | Kept and counted in the report |
| Open case, hold, recent ride, shared file | Kept | Kept |
| Retaken photos and failed forms | Never deleted | Deleted with the ride |
| New reference while deleting | Coordination in every writer | Closed by the text sweep (R4) |

### Tables and columns

- `ride_photo_holds`: `ride_id` (primary key, references `rides`), `reason`, `created_by`,
  `created_at`, `released_at`. RLS on, no policies, `GRANT` only to `service_role`. A super admin
  adds a hold with SQL. No panel screen in this version.
- `platform_config.ride_photo_retention_enabled`, created as `false`. Only the value true turns it
  on, as a boolean or as text. Anything else is off.
- No new column on existing tables.

### Function

One function, `run_ride_photo_retention()`, that only its owner and `service_role` can run.

A ride's photos are due only when **all** of this is true:

1. The ride exists, and was created more than 2 years and 7 days ago.
2. It is `completed`, `canceled` or `disputed`.
3. The text sweep already cleaned it: anonymous customer, no driver, both addresses `ANONYMIZED`.
4. It has no active hold.
5. It has no open dispute, lost item, incident, ticket or cancellation under review.
6. Every link in its rows points to its own folder.
7. No row of another ride mentions its folder.

On each run it does three things:

1. **Finish earlier work.** For due rides with no file left, clear the links: `NULL` in deliveries,
   an empty list in disputes.
2. **Stop if something looks wrong.** If versioning is on, or more than 50 rides are due, delete
   nothing and report it.
3. **Ask Storage to delete.** One request per ride and bucket, so that one failure does not stop
   the others. Each request is logged in `cron_http_calls`. `net.http_delete` to the Storage API
   was already used in production on 15 October 2026 (`CLAUDE.md`, account deletion section).

With the switch off, it only returns the counts by reason. That is the dry run.

### Schedule

- `ride-photo-retention`: Sundays at 05:00 UTC, one hour after the text sweep.
- `ride-photo-retention-report`: Sundays at 06:00 UTC, while the answers are still stored (6
  hours). It e-mails counts only: asked, deleted, failed, kept by reason, and files without a ride.
  A failure also leaves the ride id in `rpc_attempt_log`, for the Supabase support ticket.

Both exist from the start with the switch off, so they run as a weekly dry run.

### Tests

The rehearsal in `supabase/tests/<number>/` needs these cases. The first ten were tried here with a
throwaway prototype, which kept or deleted the right files in all of them:

1. Due ride with a retaken photo that has no link: every file is requested.
2. Closed dispute with photos from both parties: requested, lists emptied afterwards.
3. Ride inside the 7-day margin, and a recent ride: kept.
4. Open dispute, reopened dispute, and a `not_found` lost item: kept.
5. Hold, including one that arrives between two runs, and its release.
6. Ride not swept yet, and an old ride still in progress: kept.
7. File mentioned by another ride's dispute: kept.
8. Link that points to another site: kept.
9. Storage deletes only part of the files: links stay, and the next run asks for the rest.
10. File in the folder of a ride that does not exist: counted, not requested.
11. Switch off, missing, or with a strange value: nothing is requested.
12. Versioning on, or more than 50 rides due: nothing is requested.
13. No client role can run the function or read the holds.
14. Rides, fares, refunds and dispute statuses are identical before and after.

Also remove each rule once and check that a test fails. In the prototype, dropping any of the seven
rules tried deleted exactly the file that rule protects. Before turning it on, run it once against a
local Supabase with invented files, because plain PostgreSQL cannot test the real deletion.

### Order of work

1. **Now:** forward the legal questions.
2. **Any time:** run the count of files in the appendix. The one of rides is done (R2).
3. **During 2027:** correct the plan with this review and the legal answers, then build one migration
   with its rehearsal, switched off.
4. **After the merge:** read a few weekly dry-run e-mails.
5. **Before the first photo is due** (first half of 2028, if the six files are from June 2026 or
   earlier): publish the policy text, then turn the switch on. These are two separate approvals.

If there are still only a handful of photos by then, stop after step 4 and delete them by hand from
the dry-run list. That is the smallest option of all.

## Questions for the legal validation

1. **Start date.** We count two calendar years from the day the ride was created, even for a photo
   added later. A ride of 29 February ends on 1 March. Is that correct?
   *Recommendation: yes.*
2. **Exact moment.** We would delete between one and two weeks after the second anniversary. May the
   policy say "within 30 days after that period"?
   *Recommendation: yes. It removes any doubt about time zones and leaves room for a retry.*
3. **Open cases.** We keep the photos while the ride has an open dispute, lost item report, incident,
   support ticket or driver cancellation under review. Is that list complete, and may a case stay
   open without a limit?
   *Recommendation: yes, with a yearly check of old cases that nobody closed.*
4. **Legal hold.** Who can order one, and in what form?
   *Recommendation: the company's legal representative, in writing. It covers the whole ride and
   counts from the moment we record it.*
5. **Texts under a hold.** Today the names and addresses of a ride are erased at two years even if it
   has an open case or a claim. Should a hold stop that too?
   *Recommendation: yes. A photo without its ride proves little.*
6. **Deleted accounts.** If someone deletes their account, may we keep the photos of their deliveries
   and disputes until the two years end?
   *Recommendation: yes, because they also protect the other person, and the policy should say it.*
7. **Late reopening.** Once the photos are deleted, a reopened case will not have them. Is that
   acceptable?
   *Recommendation: yes. A case closed for that long should not be reopened.*
8. **Wording and record.** Do you approve the paragraph in PR #1823 with the changes from questions 2
   and 6? Is a count of deleted files per week enough as our record, without names or links?
   *Recommendation: yes to both.*

## Commands run

| Check | Result |
| --- | --- |
| `git fetch`, branch from `origin/master`, `pnpm install --frozen-lockfile` | Done, lockfile unchanged |
| The plan's four `git grep` commands | All match what the plan says |
| Changes since the plan's base (`82b4c71f`) in the files it cites | Two web files, 5 lines each way. The plan's facts still hold |
| The plan's calendar script | `146097 97 70907`, as stated |
| One-comparison calendar (R15), PostgreSQL 16 | 0 early, 0 late |
| `supabase/tests/00792/run.sh none` | Fails as expected: exit 1, 35 `FAIL` lines |
| `supabase/tests/00792/run.sh <00792 file>` | `PASS`, exit 0 |
| Respondent's reply on a swept ride, with the 00400 function and the 00038 policy | Dispute reopened (R6) |
| Text sweep on a ride with an open dispute | Ride unlinked and addresses erased (R7) |
| Prototype of the smallest version, 11 rides and 6 runs | Only the 2 due rides were cleaned |
| Same prototype with one rule removed at a time, 7 times | Each time, the protected ride was requested |
| Local Storage server v1.112.41: 8 delete cases and 3 calls at once | Table in R8 |
| Tests of `upload-delivery-photo`, `storage-upload`, disputes and lost items | 77 passed |
| Rider app tests of the dispute photo upload | 3 passed |
| 25 December: the count of files in production (R12) | 6 files in `delivery-photos`, 0 whose ride exists; 0 in `dispute-evidence` |
| 24 December: `supabase/tests/00814/run.sh`, without and with the migration | 11 `FAIL` lines and exit 1, then `PASS` |

The prototype and the local servers were throwaway and are not in this branch.

### NOT RUN

| Check | Why |
| --- | --- |
| The plan's 22 synthetic scenarios, and the editorial checks of PR #1823 | Their scripts are not in the branches. The cases were covered again in the prototype |
| Deleting in a bucket with versioning on | The local server left the bucket as `DISABLED` |
| `net.http_delete` from SQL to the local Storage server | `pg_net` is not installed here. The same HTTP call was tested with `curl` |
| CDN and browser cache times, backup contents | Taken from the Supabase documentation |
| Rehearsal on PostgreSQL 17, as in production | Only version 16 is installed here |
| Full test suite | This branch adds one document |

## Outside this plan

- `delivery-photos` and `dispute-evidence` are public buckets. The policy says that whoever has a
  shared delivery link can see the photo for up to 48 hours. That is true for the page, but the
  image's own address keeps working until the file is deleted. Private buckets with signed links
  would fix it (00404 left this for later). It deserves its own ticket.
- `docs/DATA_RETENTION_POLICY.md` still describes the text sweep as it was before 00427 and 00792.

## Appendix: counts for someone with access

Read only, they return totals. The first was tried on invented data only. The second also ran in
production on 24 December.

Files, and how many have no ride or no link (R1, R12):

```sql
WITH f AS (
  SELECT o.bucket_id, o.name, o.created_at,
         CASE WHEN s.seg ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN s.seg::uuid END AS ride_id
  FROM storage.objects o
  CROSS JOIN LATERAL (SELECT CASE WHEN o.bucket_id = 'delivery-photos' THEN split_part(o.name, '/', 1)
                                  WHEN o.name LIKE 'disputes/%' THEN split_part(o.name, '/', 2) END AS seg) s
  WHERE o.bucket_id IN ('delivery-photos', 'dispute-evidence')
), links AS (
  SELECT unnest(ARRAY[pickup_photo_url, delivery_photo_url]) AS url FROM public.delivery_details
  UNION ALL SELECT unnest(evidence_urls || respondent_evidence_urls) FROM public.ride_disputes
  UNION ALL SELECT unnest(photo_urls) FROM public.lost_items
  UNION ALL SELECT unnest(evidence_urls) FROM public.incident_reports)
SELECT f.bucket_id, count(*) AS files,
       count(*) FILTER (WHERE r.id IS NULL) AS without_a_ride,
       count(*) FILTER (WHERE r.id IS NOT NULL AND NOT EXISTS (
         SELECT 1 FROM links l WHERE right(l.url, length(f.name) + 1) = '/' || f.name)) AS with_a_ride_but_no_link,
       min(r.created_at)::date AS oldest_ride, min(f.created_at)::date AS oldest_file
FROM f LEFT JOIN public.rides r ON r.id = f.ride_id
GROUP BY f.bucket_id;
```

Rides whose creation date does not match their history (R2):

```sql
SELECT count(*) AS closed_rides,
       count(*) FILTER (WHERE h.first_change IS NULL) AS without_history,
       count(*) FILTER (WHERE h.first_change > r.created_at + interval '30 days') AS dated_too_early
FROM public.rides r
LEFT JOIN LATERAL (SELECT min(t.created_at) AS first_change
                   FROM public.ride_transitions t WHERE t.ride_id = r.id) h ON true
WHERE r.status IN ('completed', 'canceled', 'disputed');
```
