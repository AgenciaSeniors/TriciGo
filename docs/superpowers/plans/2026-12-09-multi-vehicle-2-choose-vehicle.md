# Multi-vehicle drivers, deliveries 2 and 3: the driver chooses his vehicle — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Work in the worktree of `feat/multi-vehicle-2`. Push, merge, applying the migration in prod and the OTA each need Eduardo's OK for that step.

**Goal:** a driver keeps up to three vehicles, each reviewed on its own, and chooses the one he works with. A vehicle with a real plate is online in one account at a time; motos and triciclos can be registered "Sin chapa".

**Spec:** `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (Jira TG-6). Delivery 1 (`00713_vehicle_on_ride`, #1311) is merged and **not applied in prod yet**: this plan needs it applied first (Task 0).

**One PR for deliveries 2 and 3.** The server change alone gives the driver nothing to use, and the screens alone cannot save anything; shipping them together halves the reviews, the rehearsal in prod and the OTA (Luis Manuel, 2026-12-09: as few PRs as the rules allow). The spec's "Deliveries" section is updated in the same PR.

**Architecture:** `vehicles.is_active` keeps its meaning for every reader: the vehicle the driver works with, now called his *chosen vehicle*. Dispatch (`find_best_drivers`, `dispatch_ride`, `accept_ride_v2`, `_driver_can_serve_ride`, `admin_ride_assist_candidates`, `find_nearby_vehicles`, `notify_offline_drivers_for_searching_rides`) already reads "the active vehicle" and is **not touched**. What changes is who can make a vehicle active: for an approved or suspended driver it is always one vehicle, and an approved one, enforced by a unique index, the rewritten vehicle guard and a check after every write of `vehicles`. One migration, `00729_multi_vehicle_drivers.sql`; the apps and the panel are JS only (OTA for the driver app, the deploy for the panel).

**Tech stack:** Postgres 17 (plpgsql triggers, SECURITY DEFINER RPCs, md5-guarded in-place patches), `@tricigo/api` / `@tricigo/utils` / `@tricigo/types` (vitest), Expo Router driver app, Next.js admin panel.

## What this plan decides differently from the spec, and why

1. **Dispatch is not patched with `AND v.review_status = 'approved'`.** The spec asked for it "where it is cheap". The invariant (the chosen vehicle of an approved or suspended driver is approved) makes it redundant, and it would mean md5-patching seven bodies, one of which (`find_best_drivers`) the open PR #1376 (00726) also patches. The invariant is checked by `vehicles_after_write` for every writer, admins and the service role included, and by the migration's self-check.
2. **"No chosen vehicle" keeps 00491's error** (`driver_has_no_active_vehicle_for_online`) instead of a new `no_vehicle_chosen`: installed apps already translate it. The new app text points to "Mis vehículos".
3. **Documents from installed apps** (no `vehicle_id`) go to the chosen vehicle, else the newest one not removed, else none yet (the onboarding uploads documents before the vehicle; its registration takes them). The spec said "reject otherwise"; an installed app only ever shows the chosen vehicle, so that is the vehicle it means, and rejecting would break its document re-upload for a driver who added a vehicle with the new app.
4. **A vehicle is approved only with its photo and its circulación** (`vehicle_documents_missing`), the vehicle-level version of 00491's "no approval without a vehicle". For a vehicle without a plate the circulación slot takes what the reviewer accepts instead (for example, the purchase invoice).
5. **A plate change on the chosen vehicle is refused online** (`vehicle_change_while_online`) and on a ride (`vehicle_change_during_ride`); offline it sends that vehicle to review and it stops being chosen. The spec says this; this plan adds that the driver's pending offers expire in the same write.
6. **The approval of a driver approves the vehicle he registered with** in a trigger on `driver_profiles` (`AFTER UPDATE OF status`), so every approval path (`ops_set_driver_status`, `auto-admin`, an admin edit) does it, not only `ops_set_driver_status`.
7. **A vehicle review is bound to the card the reviewer saw**, not only to its status and plate: `ops_vehicles` gives each card a `review_token` (`_vehicle_review_token`: md5 of the vehicle row, every field of its documents and of the driver's newest license, and the vehicles of other accounts with the same plate), and `ops_review_vehicle` refuses a decision on another token (`vehicle_changed`). What the token reads holds still until the decision commits: the vehicle and the profile are locked (a new document or license waits on them through its foreign keys), the documents and licenses are locked `FOR SHARE` (another reviewer's verification waits), and the plate's lock is taken by the review and by every write of a plate (a registration of the same plate in another account waits).
8. **The plate rule also binds a confirmation.** Confirming a plate on the chosen vehicle of an online driver takes the same per-plate lock as going online and is refused while another account is online with that plate (`plate_in_use_elsewhere`); `vehicles_after_write` checks the same for any other writer (`vehicle_in_use_elsewhere`).
9. **The backfill runs on the first application only.** A second application of the migration (a re-run of `db push`, a retry) changes no row; run again, the backfill would take the vehicles added since for rows of a redone onboarding.

## Accepted limits found while writing this plan

- **A driver who edits his vehicle at the same instant a reviewer approves his profile** can make one of the two fail with a deadlock (40P01): the approval locks the profile and then the vehicle, the edit locks the vehicle and then the profile (the 00650 order). Postgres aborts one after `deadlock_timeout` (1 s); the panel shows the error and the reviewer approves again, or the driver saves again. Both are rare and the second try works.
- **An installed app cannot save an edit of a vehicle that became "Sin chapa"** without writing a plate: its form validates the plate with `isValidPlateNumber`, and "Sin chapa" does not pass. A filler plate typed there is turned back into "Sin chapa"; a real plate is a plate change and sends that vehicle to review. The OTA of this PR removes the case; until a driver updates, he rarely edits his vehicle.
- **A suspended driver who deleted all his vehicles cannot be approved again** until support registers one for him (00491 needs a chosen vehicle; a suspended driver cannot add one). Support can insert it from the panel's SQL path.
- **Approving a driver approves his vehicle as it is at that moment.** Before approval the driver can still edit it (as before 00729), so a change made while the reviewer looks at the profile is approved with it. The same race existed before 00729, when the approval accepted the active vehicle implicitly; `ops_set_driver_status` binds only the profile status (00672).

## Verification commands for the reviewer

```bash
cd C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-2
# 00729 is free: master's top and every open PR's migrations.
git fetch -q origin master && git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -3
for pr in $(gh pr list --state open --limit 100 --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations; done | sort | tail -5
# Nothing in master after 00713, nor in an open PR, redefines the three bodies 00729 patches or rewrites.
grep -lE "tg_driver_profiles_protect_admin_fields|tg_vehicles_client_guard|_reclaim_released_ride" supabase/migrations/007[1-2]*.sql
# The vehicles policies in git: one UPDATE policy (v_update); the self-check counts it.
grep -nE "POLICY[^;]*ON (public\.)?vehicles" supabase/migrations/*.sql
# Where the online gate sits in the profile guard: above every bypass (00491), which is where 00729 adds its check.
grep -n "driver_has_no_active_vehicle_for_online\|is_admin() OR public._ops_acting_on\|auth.uid() IS NULL" supabase/migrations/00672_operator_driver_onboarding.sql | head
# Every reader of the active vehicle (unchanged on purpose).
grep -rn "is_active', true)\|is_active = true\|v.is_active" packages/api/src apps --include=*.ts --include=*.tsx | grep -i vehic | head -30
```

```sql
-- Prod, read only (MCP execute_sql). Each must give what the comment says.
-- (a) No driver with two active vehicles (the migration stops if one appears).
SELECT driver_id, count(*) FROM vehicles WHERE is_active GROUP BY 1 HAVING count(*) > 1;            -- 0 rows
-- (b) The three bodies 00729 rewrites or patches are the ones of git.
SELECT p.oid::regprocedure, md5(replace(p.prosrc, chr(13), '')) FROM pg_proc p
 WHERE p.oid IN ('public.tg_vehicles_client_guard()'::regprocedure,                                 -- e73b942bf8f3cebb15de8cd8d2b46ae2
                 'public.tg_driver_profiles_protect_admin_fields()'::regprocedure,                 -- eb950c28105cc3066e433bebcca03322
                 'public._reclaim_released_ride(uuid)'::regprocedure);                             -- 638c90286e1a40992a3e236014a0bf24
-- (c) One UPDATE-capable policy on vehicles (v_update).
SELECT polname, polcmd FROM pg_policy WHERE polrelid = 'public.vehicles'::regclass;                -- v_select r, v_insert a, v_update w, v_admin_select r
-- (d) 00713 is applied.
SELECT to_regprocedure('public._vehicle_serves_ride(uuid,uuid,text)') IS NOT NULL,
       EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'rides' AND column_name = 'vehicle_id');  -- t, t
-- (e) What the backfill will do, to compare with the rehearsal in prod (Task 8).
SELECT count(*) FILTER (WHERE NOT v.is_active) AS will_be_removed,
       count(*) FILTER (WHERE v.is_active AND dp.status::text IN ('approved','suspended')) AS will_be_approved,
       count(*) FILTER (WHERE v.is_active AND v.type::text IN ('moto','triciclo')
                         AND upper(regexp_replace(v.plate_number,'[^A-Za-z0-9]','','g')) ~ '^[A-Z]{0,2}(0+|12345|123456|1234567)$|^[A-Z]{0,2}([0-9])\2{4,}$') AS will_be_sin_chapa
  FROM vehicles v JOIN driver_profiles dp ON dp.id = v.driver_id;
```

## Files

- Create: `supabase/migrations/00729_multi_vehicle_drivers.sql` (Task 2).
- Create: `supabase/tests/00729/run.sh` (copy of `_template/run.sh`), `scaffold.sql`, `tests.sql`, `negative.sh`, `race.sh`, `reapply.sh` (Tasks 1 and 3).
- Modify: `packages/types/src/vehicle.ts`, `packages/types/src/driver.ts` (Task 4).
- Modify: `packages/utils/src/validation.ts` and its test (Task 4).
- Modify: `packages/api/src/services/driver.service.ts`, `packages/api/src/services/__tests__/driver.test.ts`; create `packages/api/src/services/vehicle-review.service.ts` and its test; modify `packages/api/src/index.ts`; modify `packages/api/src/services/admin.service.ts` (fleet cache TTL) (Tasks 4 and 6).
- Driver app (Task 5): create `apps/driver/app/profile/vehicles.tsx`, `apps/driver/app/profile/add-vehicle.tsx`; modify `apps/driver/app/profile/vehicle.tsx` (redirect), `profile/edit-vehicle.tsx`, `profile/cargo-settings.tsx`, `onboarding/vehicle-info.tsx`, `(tabs)/profile.tsx`, `(tabs)/index.tsx`, `src/components/HomeBottomSheet.tsx`, `src/hooks/useDriverRide.ts`; i18n `packages/i18n/src/locales/{es,en,pt}/driver.json`.
- Admin panel (Task 6): create `apps/admin/src/app/vehicle-review/page.tsx` and `apps/admin/src/components/vehicles/VehicleReviewCard.tsx`; modify `apps/admin/src/app/drivers/[id]/page.tsx`, `apps/admin/src/components/layout/Sidebar.tsx` (or wherever `NAV_GROUPS` lives), `apps/admin/src/lib/opsErrors.ts`, `packages/utils/src/adminPanelAccess.ts` and its test, `packages/i18n/src/locales/{es,en,pt}/admin.json`.
- Modify: `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (deliveries 2 and 3 ship together; the decisions above), `CLAUDE.md` (Task 9).

## Order of release

1. Delivery 1 in prod (Eduardo's OK for each): rehearsal in prod of 00713, apply 00713, redeploy `broadcast-emergency`, passenger OTA.
2. 00729: rehearsal in prod (Task 8), then apply (OK) at a quiet hour, right before the merge. It yields its locks after 500 ms (55P03) or loses a deadlock (40P01) instead of blocking the apps: re-run it. With 00729 applied and the panel not deployed yet, the old panel and the installed apps read `is_active` as before, but the old panel has no vehicle queue: a vehicle a driver sends back to review waits with nobody to approve it, so the merge follows the apply.
3. Merge (OK): deploys the panel and the web.
4. Driver OTA for the store runtime (1.8.x) after `@expo/fingerprint` confirms no native change (Task 7).
5. FAQ (TG-32), the driver guide and the pinned message of the drivers' group: "¿Puedo tener más de un vehículo?" → yes, up to 3.

### Task 0: Preflight

- [x] **Step 1: Worktree and branch.** `git -C C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-2 status -sb` shows `feat/multi-vehicle-2`, created from `origin/master`. Before the first commit, `git merge --ff-only origin/master` if master moved (no review has happened yet, so updating the base is free; after the cross-review, master is merged in, never rebased).
- [x] **Step 2: 00729 is still free.** The first verification command. On 2026-12-09: master's top is 00727, the open PRs reach 00728.
- [ ] **Step 3: Delivery 1 is applied in prod** (query (d)). If not, stop: the migration refuses with "00713 is not applied".
- [ ] **Step 4: The prod measurements** (queries (a), (b), (c), (e)), written into the PR description. (b) has to give exactly the three md5 of the comments; if it does not, re-capture the live body into the scaffold and rewrite the patch before going on.
- [x] **Step 5: Dependencies.** `pnpm install --frozen-lockfile` once per worktree; `git checkout HEAD -- pnpm-lock.yaml` if it moved.
- [x] **Step 6: Where the rehearsal runs.** WSL Ubuntu, Postgres 18 on `127.0.0.1:5433`, user `pgtest`, no PostGIS: the scaffold keeps the location columns as text, since no function the migration touches reads them. The CI runs Postgres 17 (the PostGIS image); the scaffold works on both. On 2026-12-09 the rehearsal ran from the repository: RED 20 failures, GREEN twice, CRLF, `negative.sh` 12, `race.sh` R1–R6, `reapply.sh` A1–A2.

### Task 1: Rehearsal scaffold and failing checks

**Files:** `supabase/tests/00729/{run.sh, scaffold.sql, tests.sql}`.

- [x] **Step 1: Copy the runner.** `cp supabase/tests/_template/run.sh supabase/tests/00729/run.sh`.
- [x] **Step 2: `scaffold.sql`.** Generated once from git (its header says from which migration each object comes) and committed as is; owned by `postgres`, which is not a superuser, as in prod:
  - roles `postgres`, `anon`, `authenticated`, `service_role`; `auth.uid()` reading `request.jwt.claim.sub`; `net.http_post` recording into `net.sent` instead of calling; a `vault.decrypted_secrets` view with a fake service key;
  - the enums (`user_role` with `operator`, `ride_status`, `driver_status`, `vehicle_type`, `document_type` with `operating_license`);
  - the tables with their prod columns: `users`, `platform_config`, `cron_http_calls`, `notification_preferences`, `admin_actions`, `rpc_attempt_log`, `rate_limits`, `driver_profiles`, `vehicles`, `driver_documents`, `rides` (with `vehicle_id`), `ride_offers` (with `vehicle_id`), `dead_driver_releases`, and the four `vehicles` policies;
  - the functions copied from the migration that last defined them: `current_user_role` and `is_admin` (00592), `get_service_role_key`, `cron_http_post` (00507), `is_ops_staff` (00668), `_ops_acting_on` (00671), `_ops_target_refusal` and `_ops_user_push` (00672), `log_rpc_attempt` (00123), `check_rate_limit` (00105), `_third_party_person_name` (00635), `_vehicle_types_for_service` (00669), 00713's helpers and triggers, `dead_driver_releases` and `_reclaim_released_ride` (00686), and the other `driver_profiles` triggers (00434, 00540, 00629, from the 00650 scaffold);
  - the three guards as prod runs them, rebuilt from the 00650 scaffold (prod bodies of 2026-10-10) plus 00650 and the 00672 patches: `tg_vehicles_client_guard` (`e73b942b…`), `tg_driver_profiles_protect_admin_fields` (`eb950c28…`) and `tg_driver_documents_protect_review`, with their triggers. The scaffold's last block stops if any of the five bodies the migration depends on differs from the md5 prod recorded.
- [x] **Step 3: The seed** (end of `scaffold.sql`): an admin (`…01`), an operator (`…02`), a passenger (`…03`), a marketing account (`…04`) and eleven drivers. Daniel (moto `M481516`, approved, plus an inactive moto from a redone onboarding), Dora (triciclo `X12345`, approved), Dario (moto `P123456`, in review), Diego and Delia (two autos with the same real plate `A372819` / `a-372 819`, approved), Dino (Confort `C556071`), Dulce (triciclo, suspended), Duarte (auto `P123456`, approved), Dana (pending, no vehicle), Doris (moto `B246813`) and Olga (an operator who is also a driver). Documents: Daniel's vehicle photo, ID and license, Dario's circulación, Diego's photo and circulación. Seed plates never repeat one digit: the filler rule treats `M111111` as a form example.
- [x] **Step 4: `tests.sql`.** Each check inserts into `rehearsal._t_fail` when it does not hold; `rehearsal.run_as(uid, sql)` runs as that user (`authenticated`, or `postgres` without a JWT for `NULL`) and returns `ok` or the error's DETAIL. The cases:

  | | Case |
  |---|---|
  | T1a–i | Backfill: an approved driver's vehicle is approved (and its real plate confirmed); the inactive row of a redone onboarding is removed; a triciclo with `X12345` becomes "Sin chapa" (still approved) and the old plate is in `admin_actions`; the same for a vehicle in review (stays pending); a real plate in two accounts stays unconfirmed in both; a suspended driver's vehicle is approved; an auto with a filler plate keeps it, unconfirmed; vehicle documents get the driver's chosen vehicle |
  | T2a–b | A second active vehicle is refused, without a JWT too; a vehicle in review cannot become an approved driver's chosen vehicle (admin write) |
  | T3a–i | After approval, a new vehicle is pending and not chosen and the driver keeps working with his moto; a triciclo with `X12345` is saved "Sin chapa"; a fourth vehicle is refused (and without a JWT); an auto with a filler plate or without a plate is refused; a suspended driver cannot add; `removed_at` sent by the driver does not take the vehicle out of the count |
  | T4a–c | A driver cannot approve his vehicle (the rest of the write saves), choose it by writing `is_active`, or remove it by writing `removed_at` |
  | T5a–p | `ops_review_vehicle`: marketing is refused; a decision on another card token is `vehicle_changed`; a rejection needs a reason; a driver in review is reviewed with his profile; an operator cannot review his own vehicle; without photo and circulación it is `vehicle_documents_missing`; the operator approves (approved, plate confirmed, not chosen since he has one), it is in `admin_actions` and the driver gets a push; an admin confirms a shared plate; an approved vehicle cannot be rejected from the queue; after the card was loaded, a type change, a new document, a document verified by another reviewer, a license changed in place and another account registering the plate each make the old card `vehicle_changed`, and the current card goes on |
  | T6a–k | `set_current_vehicle`: the offer records the chosen vehicle; a vehicle in review, another driver's vehicle, while online, and with a ride in progress are refused; offline it works, moves `is_active`, expires the pending offers; the next accepted ride records the new vehicle; the past ride keeps the vehicle it used |
  | T7a–g | Going online: an unconfirmed plate blocks nobody; with both plates confirmed the second account is refused (`vehicle_in_use_elsewhere`), also on a system path; without a chosen vehicle, 00491's error. With both accounts online, confirming the second plate is `plate_in_use_elsewhere` and a direct write of the key is `vehicle_in_use_elsewhere` |
  | T8a–f | A plate change of the chosen vehicle is refused online; offline it sends that vehicle (not the driver) to review and it stops being chosen; approving it again chooses it when he has no other; the make saves without review; an installed app writing a real plate on a "Sin chapa" vehicle is a plate change |
  | T9a–d | A rejection carries its reason; a new document for a rejected vehicle sends it back to review; a document cannot point at another driver's vehicle; a selfie belongs to no vehicle |
  | T10a–c | The onboarding registration takes the documents uploaded before it; a redone registration replaces the vehicle and takes its documents; approving the driver approves his vehicle and confirms its plate |
  | T11a–d | `remove_my_vehicle`: not the chosen one online; another one online yes; a removed vehicle cannot be edited; it frees its place in the limit |
  | T12a–b | A released ride (00686) comes back only with a chosen vehicle that serves it |
  | T13a–b | A plate another account has confirmed: that account gets "Tu chapa en otra cuenta" with "Dino C."; not twice the same day for the same plate and account |
  | T14a–f | `ops_vehicles`: a passenger is refused; the operator reads the queue; it lists a vehicle in review, not the vehicle of a driver in review, and the other account with the same plate; with a driver, all his vehicles, the chosen first |
  | T15 | `anon` cannot run the four RPCs; `authenticated` can |

- [x] **Step 5: Run it without the migration.** `PGBIN=/usr/lib/postgresql/18/bin bash supabase/tests/00729/run.sh none` → exit 1 with 20 `FAIL` lines (T1, T2a–b, T3–T14 and T7f "no migration", T15). T2a and T2b are the risk TG-6 asked about: today the database accepts two active vehicles for one driver.
- [x] **Step 6: Commit** `test(db): rehearsal of 00729, multi-vehicle drivers`.

### Task 2: The migration

> The SQL below is the draft the plan review approved. The reference is the file
> `supabase/migrations/00729_multi_vehicle_drivers.sql`, which differs where "Implementation notes"
> (at the end of this plan) says, including the guard's md5.

- [x] **Step 1: Write `supabase/migrations/00729_multi_vehicle_drivers.sql`:**

```sql
-- 00729: a driver keeps up to three vehicles, each reviewed on its own, and chooses the one he works
-- with.
--
-- Deliveries 2 and 3 of docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md; plan
-- docs/superpowers/plans/2026-12-09-multi-vehicle-2-choose-vehicle.md. Needs 00713
-- (rides.vehicle_id, ride_offers.vehicle_id, _vehicle_serves_ride).
--
-- vehicles.is_active keeps its meaning for every reader: the vehicle the driver works with, from now
-- on called his chosen vehicle. Dispatch (find_best_drivers, dispatch_ride, accept_ride_v2,
-- _driver_can_serve_ride, admin_ride_assist_candidates, find_nearby_vehicles,
-- notify_offline_drivers_for_searching_rides) already reads "the active vehicle" and is not touched.
-- What changes is who can make a vehicle active: for an approved or suspended driver it is always
-- one vehicle, approved (a unique index, the guard, and a check after every write of vehicles).
--
-- 1. vehicles: review_status, review_reason, reviewed_by, reviewed_at, removed_at, has_plate,
--    plate_key. driver_documents.vehicle_id.
-- 2. Backfill, on the first application only (run again, it would take the vehicles added since for
--    rows of a redone onboarding): the chosen vehicle of every approved or suspended driver is
--    approved; every inactive vehicle was replaced by a redone registration and is removed; motos and triciclos with a filler
--    plate become "Sin chapa" (one admin_actions row each, with the old plate); approved real plates
--    get their plate_key unless another account has the same plate; vehicle documents get the
--    driver's chosen (else newest) vehicle. Then the checks, one chosen vehicle per driver (unique
--    index) and the plate_key index.
-- 3. tg_vehicles_client_guard, rewritten (00650's body, md5 e73b942b...):
--    - every writer: at most 3 vehicles not removed per driver (vehicle_limit);
--    - a driver, before approval: a registration replaces (removes) the one before, as in 00650;
--    - a driver, after approval: a new vehicle waits for its own review, not chosen; changing the
--      type or the plate of a vehicle sends that vehicle (not the profile) back to review, and if it
--      is the chosen one, only offline and without a ride, and it stops being chosen; a rejected
--      vehicle the driver edits goes back to review; a driver never writes the review, the choice
--      (is_active) or the removal;
--    - a filler plate on a moto or a triciclo means "Sin chapa"; an auto or a confort needs a plate.
-- 4. tg_vehicles_plate (every writer): no plate means plate_number = 'Sin chapa'; plate_key stays
--    only on an approved vehicle, not removed, whose real plate did not change.
-- 5. tg_vehicles_after_write: the chosen vehicle of an approved or suspended driver is approved
--    (vehicle_not_approved otherwise, for every writer); a confirmed plate that becomes effective on
--    the chosen vehicle of an online driver obeys the one-account rule (vehicle_in_use_elsewhere,
--    for every writer); a registration before approval takes the
--    vehicle documents the app uploaded before it; a plate that another account has (plate_key)
--    notifies that account (push and inbox, once per plate, registering account and day).
-- 6. tg_driver_documents_vehicle: the vehicle of a registration, a vehicle photo or an operating
--    license (apps before 00729 do not send it); a new document for a rejected vehicle sends it back
--    to review.
-- 7. driver_profiles_approve_vehicle: approving a driver approves the vehicle he registered with.
-- 8. Going online (patch of tg_driver_profiles_protect_admin_fields, md5 eb950c28...): the chosen
--    vehicle is approved, and a vehicle with a confirmed real plate is online in one account at a
--    time (_vehicle_online_check and _plate_online_elsewhere: an advisory lock per plate, which a
--    confirmation takes too).
-- 9. _reclaim_released_ride (patch, md5 638c9028...): a released ride comes back only with a vehicle
--    that serves it.
-- 10. RPCs: set_current_vehicle and remove_my_vehicle (the driver); ops_review_vehicle and
--    ops_vehicles (admins and operators). A review is bound to the card the reviewer saw
--    (_vehicle_review_token: the vehicle, its documents and the driver's license).
-- 11. Self-checks.
--
-- Rehearsal: supabase/tests/00729/run.sh, negative.sh, race.sh and reapply.sh.

SET lock_timeout = '5s';

-- driver_profiles before vehicles: a driver going online locks his profile and then reads vehicles,
-- and this lock makes him wait before he reaches vehicles. A vehicle write locks the vehicle and
-- then the profile row (FOR UPDATE), which SHARE ROW EXCLUSIVE lets through.
LOCK TABLE public.driver_profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.vehicles IN ACCESS EXCLUSIVE MODE;
LOCK TABLE public.driver_documents IN ACCESS EXCLUSIVE MODE;

-- 0. Refuse bodies this migration does not know ---------------------------------------------------
DO $guard$
DECLARE
  v_md5 text;
BEGIN
  IF to_regprocedure('public._vehicle_serves_ride(uuid,uuid,text)') IS NULL
     OR to_regclass('public.ride_offers') IS NULL
     OR NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'rides' AND column_name = 'vehicle_id') THEN
    RAISE EXCEPTION '00729: 00713 is not applied';
  END IF;
  SELECT md5(replace(prosrc, chr(13), '')) INTO v_md5 FROM pg_proc
  WHERE oid = 'public.tg_vehicles_client_guard()'::regprocedure;
  IF v_md5 NOT IN ('e73b942bf8f3cebb15de8cd8d2b46ae2', '70d55c4c8c93edcf0981efab231e8945') THEN
    RAISE EXCEPTION '00729: tg_vehicles_client_guard has an unknown body (md5 %): not replaced', v_md5;
  END IF;
  -- The backfill (section 3) runs on the first application only: run again, it would take the
  -- vehicles added since for rows of a redone onboarding. The column the migration adds tells the
  -- first time. A setting of this transaction: when it is lost, the backfill does not run and the
  -- self-check (an approved driver on a vehicle that is not approved) stops a first application.
  PERFORM set_config('tricigo.m00729_backfill',
    CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
                       AND table_name = 'vehicles' AND column_name = 'review_status')
         THEN 'done' ELSE 'run' END, true);
END
$guard$;

-- Patches a live body: md5 checked before (old) or already patched (new); the old text must appear
-- exactly once. Literals lose \r, so a CRLF paste patches the same.
CREATE OR REPLACE FUNCTION pg_temp.patch_00729(p_fn regprocedure, p_old_md5 text, p_new_md5 text,
                                               p_old text, p_new text)
RETURNS void LANGUAGE plpgsql AS $fn$
DECLARE
  v_md5 text;
  v_def text;
  v_old text := replace(p_old, chr(13), '');
BEGIN
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 = p_new_md5 THEN
    RETURN;
  ELSIF v_md5 IS DISTINCT FROM p_old_md5 THEN
    RAISE EXCEPTION '00729: % has an unknown body (md5 %): not patched', p_fn, v_md5;
  END IF;
  v_def := pg_get_functiondef(p_fn);
  IF (length(v_def) - length(replace(v_def, v_old, ''))) / length(v_old) <> 1 THEN
    RAISE EXCEPTION '00729: % does not carry the text to patch exactly once', p_fn;
  END IF;
  EXECUTE replace(v_def, v_old, replace(p_new, chr(13), ''));
  SELECT md5(prosrc) INTO v_md5 FROM pg_proc WHERE oid = p_fn;
  IF v_md5 IS DISTINCT FROM p_new_md5 THEN
    RAISE EXCEPTION '00729: % patched to an unexpected body (md5 %)', p_fn, v_md5;
  END IF;
END
$fn$;

-- 1. Columns -----------------------------------------------------------------------------------
ALTER TABLE public.vehicles
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS review_reason text,
  ADD COLUMN IF NOT EXISTS reviewed_by uuid,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS removed_at timestamptz,
  ADD COLUMN IF NOT EXISTS has_plate boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS plate_key text;
COMMENT ON COLUMN public.vehicles.is_active IS
  '00729: the vehicle the driver works with (his chosen vehicle): at most one per driver, and for an approved or suspended driver always an approved one. Dispatch reads it.';
COMMENT ON COLUMN public.vehicles.review_status IS
  '00729: pending, approved or rejected. Written by the review (ops_review_vehicle, the approval of the driver); a driver''s change of type or plate sets it back to pending.';
COMMENT ON COLUMN public.vehicles.removed_at IS
  '00729: deleted by the driver (remove_my_vehicle) or replaced by a redone registration. The row stays for the rides that used it.';
COMMENT ON COLUMN public.vehicles.has_plate IS
  '00729: false for a moto or triciclo without a plate; plate_number is then ''Sin chapa''.';
COMMENT ON COLUMN public.vehicles.plate_key IS
  '00729: the confirmed real plate (letters and digits, upper case), set only by an approval. A vehicle with a plate_key is online in one account at a time.';

ALTER TABLE public.driver_documents
  ADD COLUMN IF NOT EXISTS vehicle_id uuid REFERENCES public.vehicles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_driver_documents_vehicle_id
  ON public.driver_documents (vehicle_id) WHERE vehicle_id IS NOT NULL;
COMMENT ON COLUMN public.driver_documents.vehicle_id IS
  '00729: the vehicle of a registration, a vehicle photo or an operating license. Filled by tg_driver_documents_vehicle when the app does not send it.';

-- 2. Plates ------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._plate_key(p_plate text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  -- 00729: a plate reduced to its letters and digits, upper case; NULL when nothing is left. The
  -- rule of plateKey in @tricigo/utils and of the 00650 guard.
  SELECT nullif(upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g')), '')
$fn$;

CREATE OR REPLACE FUNCTION public._plate_is_placeholder(p_key text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $fn$
  -- 00729: no plate, or one the forms gave as an example (P123456, X12345, P00000...). Anchored, so
  -- a real plate that only contains 12345 is not one. isPlaceholderPlate in @tricigo/utils is the
  -- same rule.
  SELECT p_key IS NULL
      OR p_key ~ '^[A-Z]{0,2}(0+|12345|123456|1234567)$'
      OR p_key ~ '^[A-Z]{0,2}([0-9])\1{4,}$'
      OR p_key IN ('SINCHAPA', 'SINPLACA')
$fn$;
-- Clients run them: the plate trigger is not SECURITY DEFINER and a check constraint calls one.
REVOKE ALL ON FUNCTION public._plate_key(text), public._plate_is_placeholder(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public._plate_key(text), public._plate_is_placeholder(text) TO authenticated, service_role;

-- 3. Backfill (the 00650 guard lets a write without a JWT through) ------------------------------
DO $backfill$
DECLARE
  v_bad text;
BEGIN
  SELECT string_agg(driver_id::text, ', ') INTO v_bad FROM (
    SELECT driver_id FROM public.vehicles WHERE is_active GROUP BY driver_id HAVING count(*) > 1) d;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00729: drivers with more than one active vehicle: %', v_bad;
  END IF;
  IF current_setting('tricigo.m00729_backfill', true) IS DISTINCT FROM 'run' THEN
    RETURN;  -- applied before: every row written since follows the triggers below
  END IF;

  -- The vehicle an approved or suspended driver works with was reviewed with his profile.
  UPDATE public.vehicles v
     SET review_status = 'approved', reviewed_at = coalesce(dp.approved_at, v.created_at)
    FROM public.driver_profiles dp
   WHERE dp.id = v.driver_id AND v.is_active AND dp.status::text IN ('approved', 'suspended')
     AND v.review_status <> 'approved';

  -- Every inactive vehicle was replaced by a redone registration (00650).
  UPDATE public.vehicles SET removed_at = coalesce(updated_at, created_at)
   WHERE NOT is_active AND removed_at IS NULL;

  -- Filler plates on motos and triciclos: "Sin chapa". The old plate stays in admin_actions.
  INSERT INTO public.admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  SELECT '00000000-0000-0000-0000-000000000001', 'vehicle_no_plate', 'vehicle', v.id::text,
         jsonb_build_object('plate_number', v.plate_number),
         jsonb_build_object('plate_number', 'Sin chapa', 'has_plate', false),
         '00729: the plate was a form example'
    FROM public.vehicles v
   WHERE v.removed_at IS NULL AND v.has_plate AND v.type::text IN ('moto', 'triciclo')
     AND public._plate_is_placeholder(public._plate_key(v.plate_number))
     AND NOT EXISTS (SELECT 1 FROM public.admin_actions a
                     WHERE a.action = 'vehicle_no_plate' AND a.target_id = v.id::text);
  UPDATE public.vehicles v SET has_plate = false, plate_number = 'Sin chapa'
   WHERE v.removed_at IS NULL AND v.has_plate AND v.type::text IN ('moto', 'triciclo')
     AND public._plate_is_placeholder(public._plate_key(v.plate_number));

  -- Confirmed real plates: approved, with a real plate that no other account has.
  UPDATE public.vehicles v SET plate_key = public._plate_key(v.plate_number)
   WHERE v.review_status = 'approved' AND v.has_plate AND v.removed_at IS NULL AND v.plate_key IS NULL
     AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number))
     AND NOT EXISTS (SELECT 1 FROM public.vehicles o
                     WHERE o.driver_id <> v.driver_id AND o.removed_at IS NULL AND o.has_plate
                       AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number));

  -- Vehicle documents: the driver's chosen vehicle, else his newest.
  UPDATE public.driver_documents d
     SET vehicle_id = coalesce(
       (SELECT v.id FROM public.vehicles v WHERE v.driver_id = d.driver_id AND v.is_active),
       (SELECT v.id FROM public.vehicles v WHERE v.driver_id = d.driver_id
         ORDER BY v.created_at DESC, v.id DESC LIMIT 1))
   WHERE d.document_type::text IN ('vehicle_registration', 'vehicle_photo', 'operating_license')
     AND d.vehicle_id IS NULL;
END
$backfill$;

-- 4. Checks and indexes ---------------------------------------------------------------------------
DO $constraints$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_review_status_valid') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_review_status_valid
      CHECK (review_status IN ('pending', 'approved', 'rejected'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_plate_needed') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_plate_needed
      CHECK (has_plate OR (type IN ('moto', 'triciclo') AND plate_number = 'Sin chapa'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_removed_not_chosen') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_removed_not_chosen
      CHECK (removed_at IS NULL OR NOT is_active);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.vehicles'::regclass
                 AND conname = 'vehicles_plate_key_confirmed') THEN
    ALTER TABLE public.vehicles ADD CONSTRAINT vehicles_plate_key_confirmed
      CHECK (plate_key IS NULL OR (review_status = 'approved' AND has_plate AND removed_at IS NULL
                                   AND plate_key = public._plate_key(plate_number)));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.driver_documents'::regclass
                 AND conname = 'driver_documents_vehicle_only_vehicle_docs') THEN
    ALTER TABLE public.driver_documents ADD CONSTRAINT driver_documents_vehicle_only_vehicle_docs
      CHECK (vehicle_id IS NULL OR document_type IN ('vehicle_registration', 'vehicle_photo', 'operating_license'));
  END IF;
END
$constraints$;
CREATE UNIQUE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver ON public.vehicles (driver_id) WHERE is_active;
CREATE INDEX IF NOT EXISTS vehicles_plate_key ON public.vehicles (plate_key) WHERE plate_key IS NOT NULL;

-- 5. The vehicle guard ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_client_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_status text;
  v_count integer;
  v_client boolean;
  v_review boolean;
BEGIN
  -- 00729. The 00729 functions (set_current_vehicle, remove_my_vehicle, ops_review_vehicle, the
  -- approval of a driver, the document trigger) and this function set app.vehicles_internal around
  -- exactly the write they need.
  IF coalesce(current_setting('app.vehicles_internal', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  v_client := auth.uid() IS NOT NULL AND NOT public.is_admin();

  -- Locks the profile: the status read here holds until the end, and a choice or a review of the
  -- same driver waits (00650).
  SELECT dp.status::text INTO v_status FROM driver_profiles dp WHERE dp.id = NEW.driver_id FOR UPDATE;

  IF TG_OP = 'INSERT' THEN
    -- Before approval a registration replaces the one before it (a retried or redone onboarding).
    IF v_client AND NEW.is_active
       AND (v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected')) THEN
      PERFORM set_config('app.vehicles_internal', '1', true);
      UPDATE vehicles SET is_active = false, removed_at = now()
       WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
      PERFORM set_config('app.vehicles_internal', '', true);
    END IF;
    SELECT count(*) INTO v_count FROM vehicles
     WHERE driver_id = NEW.driver_id AND removed_at IS NULL AND id IS DISTINCT FROM NEW.id;
    -- A driver's removed_at is reset below: it does not take a vehicle out of the count.
    IF v_count >= 3 AND (v_client OR NEW.removed_at IS NULL) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Puedes tener hasta 3 vehículos. Elimina uno para agregar otro.',
        DETAIL = 'vehicle_limit';
    END IF;
  END IF;

  IF NOT v_client THEN
    RETURN NEW;
  END IF;

  -- What only the review, the choice and the removal write.
  IF TG_OP = 'INSERT' THEN
    NEW.review_status := 'pending';
    NEW.review_reason := NULL;
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
    NEW.plate_key := NULL;
    NEW.removed_at := NULL;
  ELSE
    IF NEW.id IS DISTINCT FROM OLD.id OR NEW.driver_id IS DISTINCT FROM OLD.driver_id THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Un vehículo no se puede pasar a otra cuenta.',
        DETAIL = 'vehicle_owner_locked';
    END IF;
    IF OLD.removed_at IS NOT NULL THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Ese vehículo fue eliminado.',
        DETAIL = 'vehicle_removed';
    END IF;
    IF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Elige con qué vehículo trabajas en «Mis vehículos».',
        DETAIL = 'vehicle_active_locked';
    END IF;
    NEW.review_status := OLD.review_status;
    NEW.review_reason := OLD.review_reason;
    NEW.reviewed_by := OLD.reviewed_by;
    NEW.reviewed_at := OLD.reviewed_at;
    NEW.plate_key := OLD.plate_key;
    NEW.removed_at := OLD.removed_at;
  END IF;

  -- An app before 00729 does not send has_plate: a real plate written on a vehicle without one
  -- means it has one now.
  IF TG_OP = 'UPDATE' AND NOT OLD.has_plate AND NOT NEW.has_plate
     AND NEW.plate_number IS DISTINCT FROM OLD.plate_number
     AND NOT public._plate_is_placeholder(public._plate_key(NEW.plate_number)) THEN
    NEW.has_plate := true;
  END IF;

  -- The plate: a filler plate on a moto or a triciclo means it has none; an auto needs a real one.
  IF NEW.has_plate AND public._plate_is_placeholder(public._plate_key(NEW.plate_number))
     AND (TG_OP = 'INSERT' OR NOT OLD.has_plate OR NEW.type IS DISTINCT FROM OLD.type
          OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number)) THEN
    IF NEW.type::text IN ('moto', 'triciclo') THEN
      NEW.has_plate := false;
    ELSE
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Escribe la chapa tal como aparece en la circulación del vehículo.',
        DETAIL = 'vehicle_plate_placeholder';
    END IF;
  END IF;
  IF NOT NEW.has_plate AND NEW.type::text NOT IN ('moto', 'triciclo') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Un auto necesita chapa: escríbela tal como aparece en la circulación.',
      DETAIL = 'vehicle_plate_required';
  END IF;

  -- Not approved yet: the vehicle is reviewed with the rest of the profile.
  IF v_status IS NULL OR v_status IN ('pending_verification', 'under_review', 'rejected') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF v_status <> 'approved' THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Tu cuenta está suspendida: para agregar un vehículo, escribe a soporte.',
        DETAIL = 'vehicle_add_while_suspended';
    END IF;
    -- A vehicle added after approval waits for its own review and is not chosen.
    NEW.is_active := false;
    RETURN NEW;
  END IF;

  v_review := NEW.type IS DISTINCT FROM OLD.type OR NEW.has_plate IS DISTINCT FROM OLD.has_plate
              OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number);
  IF NOT v_review THEN
    -- Make, model, year, color, capacity, photo and cargo save as they are; a rejected vehicle the
    -- driver corrects goes back to review.
    IF OLD.review_status = 'rejected' THEN
      NEW.review_status := 'pending';
      NEW.review_reason := NULL;
      NEW.reviewed_by := NULL;
      NEW.reviewed_at := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF v_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Tu cuenta está suspendida: para cambiar el tipo o la chapa del vehículo, escribe a soporte.',
      DETAIL = 'vehicle_change_while_suspended';
  END IF;

  IF OLD.is_active THEN
    IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = NEW.driver_id
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Termina el viaje en curso antes de cambiar el tipo o la chapa del vehículo.',
        DETAIL = 'vehicle_change_during_ride';
    END IF;
    IF EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001',
        MESSAGE = 'Desconéctate antes de cambiar el tipo o la chapa del vehículo con el que trabajas.',
        DETAIL = 'vehicle_change_while_online';
    END IF;
    -- It stops being chosen until a reviewer approves it again; the offers made for it expire.
    NEW.is_active := false;
    UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
     WHERE driver_profile_id = NEW.driver_id AND status = 'pending';
  END IF;
  NEW.review_status := 'pending';
  NEW.review_reason := NULL;
  NEW.reviewed_by := NULL;
  NEW.reviewed_at := NULL;
  NEW.plate_key := NULL;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.tg_vehicles_client_guard() FROM PUBLIC, anon, authenticated;

-- 6. The plate, for every writer --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_plate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
  -- 00729: the installed apps show plate_number, so a vehicle without a plate says "Sin chapa".
  -- plate_key is the confirmed plate: it stays only on an approved vehicle, not removed, whose real
  -- plate did not change.
  IF NOT NEW.has_plate THEN
    NEW.plate_number := 'Sin chapa';
    NEW.plate_key := NULL;
  ELSIF NEW.review_status IS DISTINCT FROM 'approved' OR NEW.removed_at IS NOT NULL
        OR public._plate_is_placeholder(public._plate_key(NEW.plate_number))
        OR NEW.plate_key IS DISTINCT FROM public._plate_key(NEW.plate_number)
        OR (TG_OP = 'UPDATE' AND (NOT OLD.has_plate
             OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number))) THEN
    NEW.plate_key := NULL;
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_vehicles_plate() FROM PUBLIC, anon, authenticated;

-- 7. The notice to the other accounts with the same plate -----------------------------------------
CREATE OR REPLACE FUNCTION public._vehicle_plate_notice(p_vehicle_id uuid, p_driver_id uuid, p_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_users uuid[];
  v_name text;
  v_service_key text;
BEGIN
  -- 00729: never fails the registration that fired it.
  BEGIN
    SELECT array_agg(DISTINCT dp.user_id) INTO v_users
      FROM vehicles o JOIN driver_profiles dp ON dp.id = o.driver_id
     WHERE o.plate_key = p_key AND o.removed_at IS NULL AND o.driver_id <> p_driver_id;
    IF v_users IS NULL THEN
      RETURN;
    END IF;
    IF NOT (SELECT r.allowed FROM check_rate_limit('vehicle-plate-notice:' || p_key || ':' || p_driver_id::text, 1, 86400) r) THEN
      RETURN;
    END IF;
    SELECT coalesce(_third_party_person_name(u.full_name), 'Otra persona') INTO v_name
      FROM driver_profiles dp JOIN users u ON u.id = dp.user_id WHERE dp.id = p_driver_id;
    v_service_key := get_service_role_key();
    IF v_service_key IS NULL OR v_service_key = '' THEN
      PERFORM log_rpc_attempt('vehicle_plate_notice', auth.uid(), p_vehicle_id, 'push_failed',
        jsonb_build_object('error', 'no service role key'));
      RETURN;
    END IF;
    PERFORM cron_http_post('vehicle-plate-notice',
      url     := 'https://lqaufszburqvlslpcuac.supabase.co/functions/v1/send-push',
      headers := jsonb_build_object('Content-Type', 'application/json',
                                    'Authorization', 'Bearer ' || v_service_key, 'apikey', v_service_key),
      body    := jsonb_build_object(
        'user_ids', to_jsonb(v_users::text[]),
        'title', 'Tu chapa en otra cuenta',
        'body', format('%s registró en TriciGo un vehículo con la chapa %s, la misma de un vehículo de tu cuenta. Si no se lo prestaste, escríbenos a soporte.',
                       coalesce(v_name, 'Otra persona'), p_key),
        'category', 'system',
        'data', jsonb_build_object('type', 'vehicle_plate_notice')));
  EXCEPTION WHEN OTHERS THEN
    PERFORM log_rpc_attempt('vehicle_plate_notice', auth.uid(), p_vehicle_id, 'push_failed',
      jsonb_build_object('error', SQLERRM));
  END;
END
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_plate_notice(uuid, uuid, text) FROM PUBLIC, anon, authenticated;

-- One account online per confirmed plate: every write that would put a confirmed plate online
-- (going online, a confirmation or another write on the chosen vehicle of an online driver) asks
-- here first.
CREATE OR REPLACE FUNCTION public._plate_online_elsewhere(p_key text, p_driver_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00729: true when another account is online with a chosen vehicle whose confirmed plate is p_key.
  -- The plate's lock comes first, so two writers that would put the same plate online in two
  -- accounts run one after the other, and the second one reads the first one's commit (a new
  -- snapshot per statement in READ COMMITTED).
  IF p_key IS NULL THEN
    RETURN false;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_plate_online:' || p_key, 0));
  RETURN EXISTS (SELECT 1 FROM vehicles o JOIN driver_profiles d ON d.id = o.driver_id
                  WHERE o.plate_key = p_key AND o.is_active AND d.is_online AND o.driver_id <> p_driver_id);
END
$fn$;
REVOKE ALL ON FUNCTION public._plate_online_elsewhere(text, uuid) FROM PUBLIC, anon, authenticated;

-- 8. After a write of vehicles ------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_vehicles_after_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_status text;
  v_key text;
BEGIN
  SELECT dp.status::text INTO v_status FROM driver_profiles dp WHERE dp.id = NEW.driver_id;

  -- 00729 (1): the vehicle an approved or suspended driver works with is approved, whoever writes.
  -- Dispatch reads "the active vehicle": this keeps a vehicle in review or rejected out of it.
  IF NEW.is_active AND NEW.review_status <> 'approved' AND v_status IN ('approved', 'suspended') THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;

  -- (1b) A confirmed plate that becomes effective on the chosen vehicle of an online driver (a
  -- confirmation, an admin write): no other account may be online with it, as when going online.
  IF NEW.plate_key IS NOT NULL AND NEW.is_active
     AND (TG_OP = 'INSERT' OR OLD.plate_key IS DISTINCT FROM NEW.plate_key OR NOT OLD.is_active)
     AND EXISTS (SELECT 1 FROM driver_profiles dp WHERE dp.id = NEW.driver_id AND dp.is_online)
     AND public._plate_online_elsewhere(NEW.plate_key, NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo ya está conectado en otra cuenta.',
      DETAIL = 'vehicle_in_use_elsewhere';
  END IF;

  -- (2) A registration before approval takes the vehicle documents the app uploaded before it, or
  -- left on the vehicle it replaced.
  IF TG_OP = 'INSERT' AND NEW.is_active
     AND coalesce(v_status, 'pending_verification') IN ('pending_verification', 'under_review', 'rejected') THEN
    UPDATE driver_documents d SET vehicle_id = NEW.id
     WHERE d.driver_id = NEW.driver_id
       AND d.document_type::text IN ('vehicle_registration', 'vehicle_photo', 'operating_license')
       AND (d.vehicle_id IS NULL OR d.vehicle_id IN (SELECT v.id FROM vehicles v
                                                     WHERE v.driver_id = NEW.driver_id AND v.removed_at IS NOT NULL));
  END IF;

  -- (3) A plate written or changed, by anyone, takes the plate's lock: a review of another vehicle
  -- with this plate (whose card lists it) waits for it, or it waits for the review. Registered by a
  -- driver, the other accounts that have it confirmed are told.
  IF NEW.has_plate AND NEW.removed_at IS NULL
     AND (TG_OP = 'INSERT' OR NOT OLD.has_plate
          OR public._plate_key(NEW.plate_number) IS DISTINCT FROM public._plate_key(OLD.plate_number)) THEN
    v_key := public._plate_key(NEW.plate_number);
    IF NOT public._plate_is_placeholder(v_key) THEN
      PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_plate_online:' || v_key, 0));
      IF auth.uid() IS NOT NULL THEN
        PERFORM public._vehicle_plate_notice(NEW.id, NEW.driver_id, v_key);
      END IF;
    END IF;
  END IF;
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_vehicles_after_write() FROM PUBLIC, anon, authenticated;

-- 9. The vehicle of a vehicle document ------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.tg_driver_documents_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00729: a registration, a vehicle photo and an operating license belong to a vehicle.
  IF NEW.document_type::text NOT IN ('vehicle_registration', 'vehicle_photo', 'operating_license') THEN
    NEW.vehicle_id := NULL;
    RETURN NEW;
  END IF;
  IF NEW.vehicle_id IS NULL THEN
    -- Apps before 00729 do not send it: the chosen vehicle, else the newest not removed, else none
    -- yet (the onboarding uploads documents before the vehicle; its registration takes them).
    SELECT v.id INTO NEW.vehicle_id FROM vehicles v
     WHERE v.driver_id = NEW.driver_id AND v.removed_at IS NULL
     ORDER BY v.is_active DESC, v.created_at DESC, v.id DESC LIMIT 1;
  ELSIF NOT EXISTS (SELECT 1 FROM vehicles v WHERE v.id = NEW.vehicle_id AND v.driver_id = NEW.driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'No se pudo guardar el documento. Vuelve a subirlo desde la app.',
      DETAIL = 'document_vehicle_not_own';
  END IF;
  -- A new document for a rejected vehicle sends it back to review.
  IF TG_OP = 'INSERT' AND auth.uid() IS NOT NULL AND NEW.vehicle_id IS NOT NULL THEN
    PERFORM set_config('app.vehicles_internal', '1', true);
    UPDATE vehicles SET review_status = 'pending', review_reason = NULL, reviewed_by = NULL, reviewed_at = NULL
     WHERE id = NEW.vehicle_id AND review_status = 'rejected' AND removed_at IS NULL;
    PERFORM set_config('app.vehicles_internal', '', true);
  END IF;
  RETURN NEW;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_driver_documents_vehicle() FROM PUBLIC, anon, authenticated;

-- 10. Approving a driver approves the vehicle he registered with --------------------------------------
CREATE OR REPLACE FUNCTION public.tg_driver_profiles_approve_vehicle()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00729: the reviewer approved the profile with its vehicle (ops_set_driver_status, auto-admin, an
  -- admin edit). The 00491 gate already required an active vehicle.
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles v
     SET review_status = 'approved', review_reason = NULL, reviewed_by = auth.uid(), reviewed_at = now(),
         plate_key = CASE WHEN v.has_plate AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number))
                          THEN public._plate_key(v.plate_number) END
   WHERE v.driver_id = NEW.id AND v.is_active AND v.review_status <> 'approved';
  PERFORM set_config('app.vehicles_internal', '', true);
  RETURN NULL;
END
$fn$;
REVOKE ALL ON FUNCTION public.tg_driver_profiles_approve_vehicle() FROM PUBLIC, anon, authenticated;

-- 11. Going online -----------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._vehicle_online_check(p_driver_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_vehicle uuid;
  v_review text;
  v_key text;
BEGIN
  -- 00729: called by tg_driver_profiles_protect_admin_fields when a driver goes online, whoever
  -- writes (admins and the 00540 auto-restore included). The 00491 gate above it already refused a
  -- driver without a chosen vehicle.
  SELECT v.id, v.review_status, v.plate_key INTO v_vehicle, v_review, v_key
    FROM vehicles v WHERE v.driver_id = p_driver_id AND v.is_active;
  IF v_vehicle IS NULL THEN
    RETURN;
  END IF;
  IF v_review IS DISTINCT FROM 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'El vehículo con el que trabajas todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;
  -- One account online per confirmed plate (no plate, or one not confirmed: nothing tells two
  -- registrations apart).
  IF public._plate_online_elsewhere(v_key, p_driver_id) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001',
      MESSAGE = 'Ese vehículo ya está conectado en otra cuenta. Si es tuyo y no lo prestaste, escríbenos a soporte.',
      DETAIL = 'vehicle_in_use_elsewhere';
  END IF;
END
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_online_check(uuid) FROM PUBLIC, anon, authenticated;

SELECT pg_temp.patch_00729(
  'public.tg_driver_profiles_protect_admin_fields()'::regprocedure,
  'eb950c28105cc3066e433bebcca03322', 'a9160b907eafac51bcf394552e6d1fd8',
$old1$    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;
$old1$,
$new1$    RAISE EXCEPTION 'driver_has_no_active_vehicle_for_online: register an active vehicle before going online (driver %)', NEW.id;
  END IF;

  -- 00729: the chosen vehicle is approved, and a vehicle with a confirmed plate is online in one
  -- account at a time. Above every bypass, like the 00491 gates.
  IF NEW.is_online IS DISTINCT FROM OLD.is_online AND NEW.is_online = true THEN
    PERFORM public._vehicle_online_check(NEW.id);
  END IF;
$new1$);

-- 12. A released ride comes back only with a vehicle that serves it -------------------------------
SELECT pg_temp.patch_00729(
  'public._reclaim_released_ride(uuid)'::regprocedure,
  '638c90286e1a40992a3e236014a0bf24', '69db890d7015f9e184cf981e163b57ed',
$old2$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;
$old2$,
$new2$  IF NOT FOUND OR v_ride.status <> 'searching' OR v_ride.driver_id IS NOT NULL THEN
    RETURN NULL;
  END IF;

  -- 00729: only with a vehicle that serves this ride. While it was searching he could choose
  -- another vehicle (offline, no ride in progress).
  IF NOT EXISTS (SELECT 1 FROM public.vehicles v
                 WHERE v.driver_id = p_driver_id AND v.is_active
                   AND public._vehicle_serves_ride(v.id, p_driver_id, v_ride.service_type)) THEN
    RETURN NULL;
  END IF;
$new2$);

-- 13. The driver's RPCs ------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_current_vehicle(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_driver uuid;
  v_vehicle vehicles%ROWTYPE;
  v_online boolean;
  v_prev uuid;
  v_expired integer := 0;
BEGIN
  -- 00729: the driver chooses the vehicle he works with: his, approved, not removed; he is offline
  -- and has no ride in progress. His pending offers expire (they were for the other vehicle).
  SELECT v.driver_id INTO v_driver FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
   WHERE v.id = p_vehicle_id AND dp.user_id = v_me;
  IF v_me IS NULL OR v_driver IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No encontramos ese vehículo en tu cuenta.',
      DETAIL = 'vehicle_not_found';
  END IF;
  -- The vehicles of the driver, then his profile: the order of a vehicle write (the guard).
  PERFORM 1 FROM vehicles WHERE driver_id = v_driver ORDER BY id FOR UPDATE;
  SELECT is_online INTO v_online FROM driver_profiles WHERE id = v_driver FOR UPDATE;
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id;
  IF v_vehicle.removed_at IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese vehículo fue eliminado.', DETAIL = 'vehicle_removed';
  END IF;
  IF v_vehicle.review_status <> 'approved' THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Ese vehículo todavía no está aprobado.',
      DETAIL = 'vehicle_not_approved';
  END IF;
  IF v_online THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Desconéctate para cambiar de vehículo.',
      DETAIL = 'driver_online';
  END IF;
  IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = v_driver
             AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Termina el viaje en curso para cambiar de vehículo.',
      DETAIL = 'driver_on_ride';
  END IF;
  IF v_vehicle.is_active THEN
    RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'changed', false, 'expired_offers', 0);
  END IF;

  SELECT id INTO v_prev FROM vehicles WHERE driver_id = v_driver AND is_active;
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET is_active = false WHERE driver_id = v_driver AND is_active;
  UPDATE vehicles SET is_active = true WHERE id = v_vehicle.id;
  PERFORM set_config('app.vehicles_internal', '', true);
  UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
   WHERE driver_profile_id = v_driver AND status = 'pending';
  GET DIAGNOSTICS v_expired = ROW_COUNT;
  PERFORM log_rpc_attempt('set_current_vehicle', v_me, v_vehicle.id, 'success',
    jsonb_build_object('driver_profile_id', v_driver, 'previous_vehicle_id', v_prev, 'expired_offers', v_expired));
  RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'changed', true, 'expired_offers', v_expired);
END
$fn$;
REVOKE ALL ON FUNCTION public.set_current_vehicle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.remove_my_vehicle(p_vehicle_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_driver uuid;
  v_vehicle vehicles%ROWTYPE;
  v_online boolean;
  v_expired integer := 0;
BEGIN
  -- 00729: the driver deletes a vehicle. The row stays (rides keep showing it). The chosen one only
  -- offline and without a ride; then nothing is chosen until he picks another.
  SELECT v.driver_id INTO v_driver FROM vehicles v
    JOIN driver_profiles dp ON dp.id = v.driver_id
   WHERE v.id = p_vehicle_id AND dp.user_id = v_me;
  IF v_me IS NULL OR v_driver IS NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'No encontramos ese vehículo en tu cuenta.',
      DETAIL = 'vehicle_not_found';
  END IF;
  PERFORM 1 FROM vehicles WHERE driver_id = v_driver ORDER BY id FOR UPDATE;
  SELECT is_online INTO v_online FROM driver_profiles WHERE id = v_driver FOR UPDATE;
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id;
  IF v_vehicle.removed_at IS NOT NULL THEN
    RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'removed', false);
  END IF;
  IF v_vehicle.is_active THEN
    IF v_online THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Desconéctate para eliminar el vehículo con el que trabajas.',
        DETAIL = 'driver_online';
    END IF;
    IF EXISTS (SELECT 1 FROM rides r WHERE r.driver_id = v_driver
               AND r.status::text IN ('accepted', 'driver_en_route', 'arrived_at_pickup', 'in_progress', 'arrived_at_destination')) THEN
      RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'Termina el viaje en curso para eliminar este vehículo.',
        DETAIL = 'driver_on_ride';
    END IF;
  END IF;
  PERFORM set_config('app.vehicles_internal', '1', true);
  UPDATE vehicles SET is_active = false, removed_at = now() WHERE id = v_vehicle.id;
  PERFORM set_config('app.vehicles_internal', '', true);
  IF v_vehicle.is_active THEN
    UPDATE ride_offers SET status = 'expired', expires_at = least(expires_at, now())
     WHERE driver_profile_id = v_driver AND status = 'pending';
    GET DIAGNOSTICS v_expired = ROW_COUNT;
  END IF;
  PERFORM log_rpc_attempt('remove_my_vehicle', v_me, v_vehicle.id, 'success',
    jsonb_build_object('driver_profile_id', v_driver, 'was_chosen', v_vehicle.is_active, 'expired_offers', v_expired));
  RETURN jsonb_build_object('vehicle_id', v_vehicle.id, 'removed', true, 'was_chosen', v_vehicle.is_active);
END
$fn$;
REVOKE ALL ON FUNCTION public.remove_my_vehicle(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_my_vehicle(uuid) TO authenticated, service_role;

-- 14. The review, for admins and operators ------------------------------------------------------------
-- What a reviewer decides on: the vehicle as the card shows it, its documents and the driver's newest
-- license (every field of each), and the vehicles of other accounts with the same plate. ops_vehicles
-- hands it out with each card; ops_review_vehicle refuses a decision taken on another version
-- (vehicle_changed). UTC, so the text of the timestamps does not depend on the session.
CREATE OR REPLACE FUNCTION public._vehicle_review_token(p_vehicle_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
SET "TimeZone" TO 'UTC'
AS $fn$
  -- 00729.
  SELECT md5(jsonb_build_object(
           'vehicle', to_jsonb(v) - 'updated_at',
           'documents', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id)
                                    FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
           'license', (SELECT to_jsonb(d) FROM driver_documents d
                        WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
                        ORDER BY d.uploaded_at DESC, d.id DESC LIMIT 1),
           'same_plate', coalesce((SELECT jsonb_agg(jsonb_build_array(o.id, o.driver_id, o.review_status,
                                                                      o.plate_key IS NOT NULL, o.removed_at IS NULL)
                                                    ORDER BY o.id)
                                     FROM vehicles o
                                    WHERE v.has_plate AND o.has_plate AND o.driver_id <> v.driver_id
                                      AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number)),
                                  '[]'::jsonb))::text)
    FROM vehicles v WHERE v.id = p_vehicle_id
$fn$;
REVOKE ALL ON FUNCTION public._vehicle_review_token(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.ops_review_vehicle(p_vehicle_id uuid, p_decision text,
                                                     p_expected_token text, p_reason text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
DECLARE
  v_me uuid := auth.uid();
  v_reason text := NULLIF(btrim(coalesce(p_reason, '')), '');
  v_vehicle vehicles%ROWTYPE;
  v_dp driver_profiles%ROWTYPE;
  v_refusal text;
  v_key text;
  v_choose boolean := false;
  v_confirm boolean;
  v_label text;
  v_title text;
  v_body text;
BEGIN
  -- 00729: a vehicle added or changed after the driver's approval (pending), or an approved one
  -- whose plate is not confirmed yet (confirm: approve again). Bound to the card the reviewer saw.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  IF p_decision IS NULL OR p_decision NOT IN ('approve', 'reject') THEN
    RETURN jsonb_build_object('error', 'invalid_decision');
  END IF;
  IF p_decision = 'reject' AND (v_reason IS NULL OR length(v_reason) < 3) THEN
    RETURN jsonb_build_object('error', 'reason_required');
  END IF;

  -- The vehicle, then the profile: the order of every vehicle write. A document being attached
  -- holds the vehicle (its foreign key) until it commits, so the token below includes it.
  SELECT * INTO v_vehicle FROM vehicles WHERE id = p_vehicle_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'vehicle_not_found');
  END IF;
  SELECT * INTO v_dp FROM driver_profiles WHERE id = v_vehicle.driver_id FOR UPDATE;
  v_refusal := public._ops_target_refusal(v_dp.user_id);
  IF v_refusal IS NOT NULL THEN
    RETURN jsonb_build_object('error', v_refusal);
  END IF;
  -- What the token reads holds still until this decision commits: the vehicle and the profile are
  -- locked above (a new document or license waits on them through its foreign keys); the documents
  -- and licenses here (a verification or a rejection by another reviewer waits); and the plate (a
  -- registration of the same plate in another account waits, vehicles_after_write).
  PERFORM 1 FROM driver_documents d
   WHERE d.vehicle_id = v_vehicle.id
      OR (d.driver_id = v_vehicle.driver_id AND d.document_type::text = 'drivers_license')
     FOR SHARE;
  IF v_vehicle.has_plate AND NOT public._plate_is_placeholder(public._plate_key(v_vehicle.plate_number)) THEN
    PERFORM pg_advisory_xact_lock(hashtextextended('vehicle_plate_online:' || public._plate_key(v_vehicle.plate_number), 0));
  END IF;
  IF public._vehicle_review_token(v_vehicle.id) IS DISTINCT FROM p_expected_token THEN
    RETURN jsonb_build_object('error', 'vehicle_changed', 'review_status', v_vehicle.review_status);
  END IF;
  IF v_dp.status::text NOT IN ('approved', 'suspended') THEN
    -- The vehicle of a driver in review is reviewed with him (ops_set_driver_status).
    RETURN jsonb_build_object('error', 'driver_in_review');
  END IF;
  v_confirm := v_vehicle.review_status = 'approved';
  IF v_vehicle.removed_at IS NOT NULL
     OR NOT (v_vehicle.review_status = 'pending'
             OR (v_confirm AND p_decision = 'approve' AND v_vehicle.has_plate AND v_vehicle.plate_key IS NULL
                 AND NOT public._plate_is_placeholder(public._plate_key(v_vehicle.plate_number)))) THEN
    RETURN jsonb_build_object('error', 'invalid_transition', 'review_status', v_vehicle.review_status);
  END IF;
  -- A vehicle is approved on its photo and its circulación (or what stands for it without a plate),
  -- as a driver is approved on his vehicle (00491).
  IF p_decision = 'approve' AND NOT v_confirm
     AND (SELECT count(DISTINCT d.document_type) FROM driver_documents d
           WHERE d.vehicle_id = v_vehicle.id
             AND d.document_type::text IN ('vehicle_photo', 'vehicle_registration')) < 2 THEN
    RETURN jsonb_build_object('error', 'vehicle_documents_missing');
  END IF;

  IF p_decision = 'approve' THEN
    v_key := CASE WHEN v_vehicle.has_plate AND NOT public._plate_is_placeholder(public._plate_key(v_vehicle.plate_number))
                  THEN public._plate_key(v_vehicle.plate_number) END;
    -- Confirming the plate of a vehicle that is online now: no other account may be online with it
    -- (the going-online rule; vehicles_after_write checks it again for any other writer).
    IF v_key IS NOT NULL AND v_vehicle.is_active AND v_dp.is_online
       AND public._plate_online_elsewhere(v_key, v_dp.id) THEN
      RETURN jsonb_build_object('error', 'plate_in_use_elsewhere');
    END IF;
    -- A driver left without a chosen vehicle (his only one went back to review) works with it again.
    v_choose := NOT v_confirm AND NOT v_dp.is_online
                AND NOT EXISTS (SELECT 1 FROM vehicles WHERE driver_id = v_dp.id AND is_active);
  END IF;

  v_label := CASE v_vehicle.type::text WHEN 'moto' THEN 'moto' WHEN 'triciclo' THEN 'triciclo'
                                       WHEN 'confort' THEN 'auto Confort' ELSE 'auto' END;
  PERFORM set_config('app.vehicles_internal', '1', true);
  IF p_decision = 'approve' THEN
    UPDATE vehicles
       SET review_status = 'approved', review_reason = NULL, reviewed_by = v_me, reviewed_at = now(),
           plate_key = v_key, is_active = (is_active OR v_choose)
     WHERE id = v_vehicle.id;
    v_title := 'Vehículo aprobado';
    v_body := format('Aprobamos tu %s %s.', v_label,
                     CASE WHEN v_vehicle.has_plate THEN v_vehicle.plate_number ELSE 'sin chapa' END)
              || CASE WHEN v_choose THEN ' Ya puedes conectarte con él.'
                      ELSE ' Para trabajar con él, elígelo en «Mis vehículos» cuando estés desconectado.' END;
  ELSE
    UPDATE vehicles
       SET review_status = 'rejected', review_reason = v_reason, reviewed_by = v_me, reviewed_at = now(), plate_key = NULL
     WHERE id = v_vehicle.id;
    v_title := 'Vehículo no aprobado';
    v_body := format('No aprobamos tu %s: %s', v_label, v_reason);
  END IF;
  PERFORM set_config('app.vehicles_internal', '', true);

  INSERT INTO admin_actions (admin_id, action, target_type, target_id, old_values, new_values, reason)
  VALUES (v_me,
          CASE WHEN p_decision = 'reject' THEN 'reject_vehicle' WHEN v_confirm THEN 'confirm_vehicle_plate' ELSE 'approve_vehicle' END,
          'vehicle', v_vehicle.id::text,
          jsonb_build_object('review_status', v_vehicle.review_status, 'type', v_vehicle.type,
                             'plate_number', v_vehicle.plate_number, 'driver_profile_id', v_dp.id),
          jsonb_build_object('review_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
                             'chosen', v_choose),
          v_reason);

  IF NOT v_confirm THEN
    PERFORM public._ops_user_push('ops_review_vehicle', v_vehicle.id, v_dp.user_id, v_title, v_body,
      jsonb_build_object('type', 'vehicle_review', 'vehicle_id', v_vehicle.id,
                         'status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END));
  END IF;
  RETURN jsonb_build_object('success', true,
                            'review_status', CASE WHEN p_decision = 'approve' THEN 'approved' ELSE 'rejected' END,
                            'chosen', v_choose);
END
$fn$;
REVOKE ALL ON FUNCTION public.ops_review_vehicle(uuid, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_review_vehicle(uuid, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ops_vehicles(p_driver_id uuid DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $fn$
BEGIN
  -- 00729: without a driver, the review queue: vehicles in review, and approved ones whose plate is
  -- not confirmed, of approved or suspended drivers, oldest first. With a driver: all his vehicles,
  -- removed ones included, the chosen one first. Each with its documents and the other accounts
  -- that have the same plate.
  IF NOT public.is_ops_staff() THEN
    RETURN jsonb_build_object('error', 'forbidden');
  END IF;
  RETURN jsonb_build_object('vehicles', coalesce((
    SELECT jsonb_agg(q.card ORDER BY q.k1, q.k2, q.k3)
      FROM (
        SELECT jsonb_build_object(
                 'id', v.id, 'driver_id', v.driver_id, 'type', v.type, 'make', v.make, 'model', v.model,
                 'year', v.year, 'color', v.color, 'plate_number', v.plate_number, 'has_plate', v.has_plate,
                 'capacity', v.capacity, 'photo_url', v.photo_url, 'accepts_cargo', v.accepts_cargo,
                 'is_active', v.is_active, 'review_status', v.review_status, 'review_reason', v.review_reason,
                 'reviewed_at', v.reviewed_at, 'removed_at', v.removed_at, 'created_at', v.created_at,
                 'plate_confirmed', v.plate_key IS NOT NULL,
                 'review_token', public._vehicle_review_token(v.id),
                 'plate_to_confirm', v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                                     AND v.removed_at IS NULL
                                     AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)),
                 'driver', jsonb_build_object('id', dp.id, 'user_id', dp.user_id, 'full_name', u.full_name,
                                              'phone', u.phone, 'status', dp.status, 'is_online', dp.is_online),
                 'documents', coalesce((
                   SELECT jsonb_agg(jsonb_build_object('id', d.id, 'document_type', d.document_type,
                                                       'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                                       'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified,
                                                       'rejection_reason', d.rejection_reason)
                                    ORDER BY d.uploaded_at DESC)
                     FROM driver_documents d WHERE d.vehicle_id = v.id), '[]'::jsonb),
                 'license', (
                   SELECT jsonb_build_object('id', d.id, 'storage_path', d.storage_path, 'mime_type', d.mime_type,
                                             'uploaded_at', d.uploaded_at, 'is_verified', d.is_verified)
                     FROM driver_documents d
                    WHERE d.driver_id = v.driver_id AND d.document_type::text = 'drivers_license'
                    ORDER BY d.uploaded_at DESC LIMIT 1),
                 'same_plate', coalesce((
                   SELECT jsonb_agg(jsonb_build_object('driver_id', o.driver_id, 'vehicle_id', o.id,
                                                       'full_name', ou.full_name, 'review_status', o.review_status,
                                                       'is_active', o.is_active, 'plate_confirmed', o.plate_key IS NOT NULL,
                                                       'is_online', od.is_online)
                                    ORDER BY o.created_at)
                     FROM vehicles o
                     JOIN driver_profiles od ON od.id = o.driver_id
                     JOIN users ou ON ou.id = od.user_id
                    WHERE v.has_plate AND o.has_plate AND o.removed_at IS NULL AND o.driver_id <> v.driver_id
                      AND public._plate_key(o.plate_number) = public._plate_key(v.plate_number)), '[]'::jsonb)
               ) AS card,
               CASE WHEN p_driver_id IS NULL THEN 0 WHEN v.is_active THEN 0 WHEN v.removed_at IS NULL THEN 1 ELSE 2 END AS k1,
               CASE WHEN p_driver_id IS NULL THEN v.created_at END AS k2,
               CASE WHEN p_driver_id IS NOT NULL THEN -extract(epoch FROM v.created_at) END AS k3
          FROM vehicles v
          JOIN driver_profiles dp ON dp.id = v.driver_id
          JOIN users u ON u.id = dp.user_id
         WHERE (p_driver_id IS NOT NULL AND v.driver_id = p_driver_id)
            OR (p_driver_id IS NULL AND v.removed_at IS NULL AND dp.status::text IN ('approved', 'suspended')
                AND (v.review_status = 'pending'
                     OR (v.review_status = 'approved' AND v.has_plate AND v.plate_key IS NULL
                         AND NOT public._plate_is_placeholder(public._plate_key(v.plate_number)))))
      ) q), '[]'::jsonb));
END
$fn$;
REVOKE ALL ON FUNCTION public.ops_vehicles(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.ops_vehicles(uuid) TO authenticated, service_role;

-- 15. Triggers -------------------------------------------------------------------------------------
-- trg_vehicles_client_guard stays (BEFORE INSERT OR UPDATE); vehicles_plate sorts after it, so the
-- plate sees the guard's "Sin chapa" decision.
CREATE OR REPLACE TRIGGER vehicles_plate
  BEFORE INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_plate();
CREATE OR REPLACE TRIGGER vehicles_after_write
  AFTER INSERT OR UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.tg_vehicles_after_write();
CREATE OR REPLACE TRIGGER driver_documents_vehicle
  BEFORE INSERT OR UPDATE OF vehicle_id, document_type ON public.driver_documents
  FOR EACH ROW EXECUTE FUNCTION public.tg_driver_documents_vehicle();
CREATE OR REPLACE TRIGGER driver_profiles_approve_vehicle
  AFTER UPDATE OF status ON public.driver_profiles
  FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
  EXECUTE FUNCTION public.tg_driver_profiles_approve_vehicle();

-- 16. Pasted from Windows (CRLF), the new bodies would carry \r: recreate them without it.
DO $fix$
DECLARE
  v_fn regprocedure;
  v_def text;
BEGIN
  FOREACH v_fn IN ARRAY ARRAY[
    'public._plate_key(text)', 'public._plate_is_placeholder(text)', 'public.tg_vehicles_client_guard()',
    'public.tg_vehicles_plate()', 'public._vehicle_plate_notice(uuid,uuid,text)', 'public.tg_vehicles_after_write()',
    'public.tg_driver_documents_vehicle()', 'public.tg_driver_profiles_approve_vehicle()',
    'public._vehicle_online_check(uuid)', 'public.set_current_vehicle(uuid)', 'public.remove_my_vehicle(uuid)',
    'public.ops_review_vehicle(uuid,text,text,text)', 'public.ops_vehicles(uuid)',
    'public._plate_online_elsewhere(text,uuid)', 'public._vehicle_review_token(uuid)'
  ]::regprocedure[] LOOP
    v_def := pg_get_functiondef(v_fn);
    IF position(chr(13) IN v_def) > 0 THEN
      EXECUTE replace(v_def, chr(13), '');
    END IF;
  END LOOP;
END
$fix$;

-- 17. Self-checks ------------------------------------------------------------------------------------
DO $check$
DECLARE
  v_bad text;
  v_fn text;
BEGIN
  SELECT string_agg(f.fn || ' ' || coalesce(md5(p.prosrc), 'missing'), ', ') INTO v_bad
  FROM (VALUES
    ('public.tg_vehicles_client_guard()', '70d55c4c8c93edcf0981efab231e8945'),
    ('public.tg_driver_profiles_protect_admin_fields()', 'a9160b907eafac51bcf394552e6d1fd8'),
    ('public._reclaim_released_ride(uuid)', '69db890d7015f9e184cf981e163b57ed')
  ) AS f(fn, want)
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(f.fn)
  WHERE md5(p.prosrc) IS DISTINCT FROM f.want;
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION '00729: bodies are not the ones of git: %', v_bad;
  END IF;

  -- One chosen vehicle per driver, approved for an approved or suspended driver.
  IF EXISTS (SELECT 1 FROM vehicles v JOIN driver_profiles dp ON dp.id = v.driver_id
             WHERE v.is_active AND v.review_status <> 'approved' AND dp.status::text IN ('approved', 'suspended')) THEN
    RAISE EXCEPTION '00729: an approved driver works with a vehicle that is not approved';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_index i WHERE i.indrelid = 'public.vehicles'::regclass
                 AND i.indexrelid = 'public.vehicles_one_chosen_per_driver'::regclass AND i.indisunique
                 AND pg_get_expr(i.indpred, i.indrelid) = 'is_active') THEN
    RAISE EXCEPTION '00729: the one-chosen-vehicle index is missing';
  END IF;

  -- The triggers, in an order that matters: the 00650 guard before the plate trigger.
  IF (SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
       ('trg_vehicles_client_guard', 'vehicles_plate', 'vehicles_after_write', 'driver_documents_vehicle',
        'driver_profiles_approve_vehicle')) <> 5 THEN
    RAISE EXCEPTION '00729: a trigger is missing or disabled';
  END IF;

  -- No client writes what only the review writes: the guard resets it, and nothing else lets a
  -- client update vehicles (v_update is the only UPDATE policy).
  IF (SELECT count(*) FROM pg_policy WHERE polrelid = 'public.vehicles'::regclass AND polcmd IN ('w', '*')) <> 1 THEN
    RAISE EXCEPTION '00729: vehicles has an UPDATE policy this migration does not know';
  END IF;

  -- Clients cannot run the internals; drivers and staff can run their RPCs.
  FOREACH v_fn IN ARRAY ARRAY['public.tg_vehicles_client_guard()', 'public.tg_vehicles_plate()',
                              'public._vehicle_plate_notice(uuid,uuid,text)', 'public.tg_vehicles_after_write()',
                              'public.tg_driver_documents_vehicle()', 'public.tg_driver_profiles_approve_vehicle()',
                              'public._vehicle_online_check(uuid)', 'public._plate_online_elsewhere(text,uuid)',
                              'public._vehicle_review_token(uuid)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00729: clients can execute %', v_fn;
    END IF;
  END LOOP;
  FOREACH v_fn IN ARRAY ARRAY['public.set_current_vehicle(uuid)', 'public.remove_my_vehicle(uuid)',
                              'public.ops_review_vehicle(uuid,text,text,text)', 'public.ops_vehicles(uuid)',
                              'public._plate_key(text)', 'public._plate_is_placeholder(text)'] LOOP
    IF has_function_privilege('anon', v_fn, 'EXECUTE') OR NOT has_function_privilege('authenticated', v_fn, 'EXECUTE') THEN
      RAISE EXCEPTION '00729: wrong grants on %', v_fn;
    END IF;
  END LOOP;
END
$check$;

RESET lock_timeout;
NOTIFY pgrst, 'reload schema';
```

- [x] **Step 2: Run the rehearsal with it.** `bash supabase/tests/00729/run.sh supabase/migrations/00729_multi_vehicle_drivers.sql` → `PASS` (the migration runs twice, the second time as a no-op).
- [x] **Step 3: From a CRLF copy.** `sed 's/$/\r/' <migration> > /tmp/00729_crlf.sql && bash supabase/tests/00729/run.sh /tmp/00729_crlf.sql` → `PASS` (the literals of the patches drop `\r`; section 16 recreates the new bodies without it; the self-check compares the md5 without `\r`).
- [x] **Step 4: Commit** `feat(db): drivers keep up to three vehicles and choose one (00729)`.

### Task 3: Negative tests, the races and the second application

- [x] **Step 1: `supabase/tests/00729/negative.sh`** — every self-check has to refuse the thing it guards:

```bash
#!/usr/bin/env bash
# Negative tests of 00729's self-checks: each case breaks one thing the migration must refuse, and
# the migration has to fail with the expected message.
#   supabase/tests/00729/negative.sh supabase/migrations/00729_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: negative.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00729_neg"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
fresh() {
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
}
failed=0
check_out() {  # $1 name, $2 status of the migration run, $3 its output, $4 text the error must contain
  if [ "$2" -eq 0 ]; then echo "FAIL $1: the migration did not refuse"; failed=1; return; fi
  case "$3" in
    *"$4"*) echo "ok $1" ;;
    *) echo "FAIL $1: refused with another error: ${3//$'\r'/}"; failed=1 ;;
  esac
}
expect_fail() {  # $1 name, $2 SQL that breaks the database, $3 text the error must contain
  fresh
  db -c "$2" >/dev/null || { echo "could not prepare $1"; exit 2; }
  local out st
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$MIG" 2>&1); st=$?
  check_out "$1" "$st" "$out" "$3"
}
# For what the migration creates itself, the case edits a copy of it.
expect_fail_edited() {  # $1 name, $2 sed expression for the migration, $3 text the error must contain
  fresh
  local edited out st; edited="$(mktemp)"
  sed "$2" "$MIG" > "$edited"
  if cmp -s "$MIG" "$edited"; then echo "FAIL $1: the edit changed nothing"; failed=1; rm -f "$edited"; return; fi
  out=$(db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$edited" 2>&1); st=$?
  rm -f "$edited"
  check_out "$1" "$st" "$out" "$3"
}

expect_fail "N1 00713 not applied" \
  "SET ROLE postgres; DROP FUNCTION public._vehicle_serves_ride(uuid, uuid, text) CASCADE;" \
  "00713 is not applied"

expect_fail "N2 a vehicle guard with an unknown body is not replaced" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_vehicles_client_guard()'::regprocedure), 'RETURN NEW;', 'RETURN  NEW;'); END \$x\$;" \
  "tg_vehicles_client_guard has an unknown body"

expect_fail "N3 a profile guard with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public.tg_driver_profiles_protect_admin_fields()'::regprocedure), 'RETURN NEW;', 'RETURN  NEW;'); END \$x\$;" \
  "tg_driver_profiles_protect_admin_fields() has an unknown body"

expect_fail "N4 a reclaim with an unknown body is not patched" \
  "SET ROLE postgres; DO \$x\$ BEGIN EXECUTE replace(pg_get_functiondef('public._reclaim_released_ride(uuid)'::regprocedure), 'RETURN NULL;', 'RETURN  NULL;'); END \$x\$;" \
  "_reclaim_released_ride(uuid) has an unknown body"

expect_fail "N5 a driver with two active vehicles stops the migration" \
  "INSERT INTO public.vehicles (id, driver_id, type, plate_number, is_active) VALUES ('c0000000-0000-4000-8000-0000000000ff', 'b0000000-0000-4000-8000-000000000002', 'moto', 'K246810', true);" \
  "drivers with more than one active vehicle"

expect_fail "N6 an UPDATE policy the migration does not know" \
  "SET ROLE postgres; CREATE POLICY v_update_extra ON public.vehicles FOR UPDATE USING (true);" \
  "vehicles has an UPDATE policy this migration does not know"

expect_fail "N7 a disabled vehicle guard" \
  "SET ROLE postgres; ALTER TABLE public.vehicles DISABLE TRIGGER trg_vehicles_client_guard;" \
  "a trigger is missing or disabled"

expect_fail_edited "N8 a backfill that leaves an approved driver on a vehicle in review" \
  "s/SET review_status = 'approved', reviewed_at = coalesce(dp.approved_at, v.created_at)/SET review_status = 'pending', reviewed_at = coalesce(dp.approved_at, v.created_at)/" \
  "an approved driver works with a vehicle that is not approved"

expect_fail_edited "N9 a one-chosen index that is not unique" \
  "s/CREATE UNIQUE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver/CREATE INDEX IF NOT EXISTS vehicles_one_chosen_per_driver/" \
  "the one-chosen-vehicle index is missing"

expect_fail_edited "N10 an internal function clients can run" \
  "s/^REVOKE ALL ON FUNCTION public._vehicle_online_check(uuid) FROM PUBLIC, anon, authenticated;/GRANT EXECUTE ON FUNCTION public._vehicle_online_check(uuid) TO authenticated;/" \
  "clients can execute public._vehicle_online_check(uuid)"

expect_fail_edited "N11 a driver RPC drivers cannot run" \
  "s/^GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO authenticated, service_role;/GRANT EXECUTE ON FUNCTION public.set_current_vehicle(uuid) TO service_role;/" \
  "wrong grants on public.set_current_vehicle(uuid)"

expect_fail_edited "N12 a guard body that is not the one of git" \
  "s/MESSAGE = 'Ese vehículo fue eliminado.',\$/MESSAGE = 'Este vehículo fue eliminado.',/" \
  "bodies are not the ones of git: public.tg_vehicles_client_guard()"

"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
```

- [x] **Step 2: `supabase/tests/00729/race.sh`** — two sessions at the same instant: two accounts going online with the same confirmed plate; a confirmation against a driver going online, in both orders; two confirmations of the same plate on two online accounts; a document verified while the review decides. The controls, without the plate lock and without the documents' lock, prove the results come from the locks:

```bash
#!/usr/bin/env bash
# One account online per confirmed plate, under races (two sessions, the second starts 1 s after the
# first, which holds its transaction 3 s):
#   R1  two accounts with the same confirmed plate go online at the same instant: one gets online;
#   R2  a reviewer confirms Delia's plate (she is online) while Diego goes online with it: Diego waits
#       and is refused;
#   R3  Diego goes online while a reviewer confirms Delia's plate: the confirmation waits and is
#       refused (plate_in_use_elsewhere);
#   R4  two reviewers confirm the same plate on two accounts that are both online: one confirmation
#       is effective, the other is refused;
#   R5  another reviewer verifies a document of a vehicle while its review decides on the card loaded
#       before: the decision waits and is refused as stale;
#   R6  the controls: R1, R2 and R4 against a copy of the migration without the plate lock let both
#       accounts online with the plate, and R5 without the documents' lock approves on the old card,
#       so the results above come from the locks and not from the timing.
#   supabase/tests/00729/race.sh supabase/migrations/00729_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: race.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00729_race"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
ADMIN=a0000000-0000-4000-8000-000000000001
DIEGO_USER=a0000000-0000-4000-8000-000000000014; DIEGO=b0000000-0000-4000-8000-000000000004
DELIA_USER=a0000000-0000-4000-8000-000000000015; DELIA=b0000000-0000-4000-8000-000000000005
DIEGO_CAR=c0000000-0000-4000-8000-000000000005; DELIA_CAR=c0000000-0000-4000-8000-000000000006
OPERATOR=a0000000-0000-4000-8000-000000000002
NEW_CAR=c0000000-0000-4000-8000-000000000201; NEW_PHOTO=e0000000-0000-4000-8000-000000000201; NEW_CIRC=e0000000-0000-4000-8000-000000000202
as_user() {  # $1 user id, $2 SQL, run inside BEGIN ... COMMIT with that JWT subject
  echo "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', '$1', true); $2 COMMIT;"
}
online_with_key() {
  db -c "SELECT count(*) FROM public.driver_profiles dp JOIN public.vehicles v ON v.driver_id = dp.id AND v.is_active
         WHERE dp.id IN ('$DIEGO', '$DELIA') AND dp.is_online AND v.plate_key = 'A372819'"
}
fresh() {  # $1 migration file: both autos approved with the same plate, both drivers offline
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "migration failed"; exit 2; }
  db -c "UPDATE public.driver_profiles SET is_online = false WHERE id IN ('$DIEGO', '$DELIA');" >/dev/null || { echo "could not prepare"; exit 2; }
}
both_confirmed() { db -c "UPDATE public.vehicles SET plate_key = 'A372819' WHERE id IN ('$DIEGO_CAR', '$DELIA_CAR');" >/dev/null; }
# Delia online with her plate unconfirmed, Diego's confirmed and offline.
delia_online_unconfirmed() {
  db -c "UPDATE public.vehicles SET plate_key = 'A372819' WHERE id = '$DIEGO_CAR';
         UPDATE public.driver_profiles SET is_online = true WHERE id = '$DELIA';" >/dev/null
}
race_online_online() {  # $1 migration: R1
  fresh "$1"; both_confirmed
  db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DELIA_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DELIA';")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_confirm_then_online() {  # $1 migration: R2
  fresh "$1"; delia_online_unconfirmed
  # The card's token is read before (the reviewer loaded the card); the call runs as the admin.
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO';")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_online_then_confirm() {  # $1 migration: R3
  fresh "$1"; delia_online_unconfirmed
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$DIEGO_USER" "UPDATE public.driver_profiles SET is_online = true WHERE id = '$DIEGO'; SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok');")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}

race_confirm_confirm() {  # $1 migration: R4
  fresh "$1"
  db -c "UPDATE public.driver_profiles SET is_online = true WHERE id IN ('$DIEGO', '$DELIA');" >/dev/null
  local tok_a tok_b
  tok_a=$(db -c "SELECT public._vehicle_review_token('$DIEGO_CAR')"); tok_b=$(db -c "SELECT public._vehicle_review_token('$DELIA_CAR')")
  db -c "$(as_user "$ADMIN" "SELECT public.ops_review_vehicle('$DIEGO_CAR', 'approve', '$tok_a'); SELECT pg_sleep(3);")" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$OPERATOR" "SELECT public.ops_review_vehicle('$DELIA_CAR', 'approve', '$tok_b');")" 2>&1)
  wait "$a"; echo "$(online_with_key)|${out//$'\n'/ }"
}
race_document_review() {  # $1 migration: R5
  fresh "$1"
  db -c "$(as_user "$DIEGO_USER" "INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES ('$NEW_CAR', '$DIEGO', 'auto', 'K505050');
           INSERT INTO public.driver_documents (id, driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
             ('$NEW_PHOTO', '$DIEGO', 'vehicle_photo', 'driver-docs/$DIEGO/vehicle_photo/5-a.jpg', 'a.jpg', '$NEW_CAR'),
             ('$NEW_CIRC', '$DIEGO', 'vehicle_registration', 'driver-docs/$DIEGO/vehicle_registration/5-c.jpg', 'c.jpg', '$NEW_CAR');")" >/dev/null \
    || { echo "could not add the vehicle"; exit 2; }
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('$NEW_CAR')")
  db -c "BEGIN; UPDATE public.driver_documents SET is_verified = false, rejection_reason = 'Borrosa' WHERE id = '$NEW_PHOTO'; SELECT pg_sleep(3); COMMIT;" >/dev/null 2>&1 &
  local a=$!; sleep 1
  local out; out=$(db -c "$(as_user "$OPERATOR" "SELECT public.ops_review_vehicle('$NEW_CAR', 'approve', '$tok');")" 2>&1)
  wait "$a"; echo "$(db -c "SELECT review_status FROM public.vehicles WHERE id = '$NEW_CAR'")|${out//$'\n'/ }"
}

failed=0
check() {  # $1 name, $2 result, $3 shell pattern the result must match
  case "$2" in $3) echo "ok $1" ;; *) echo "FAIL $1: $2"; failed=1 ;; esac
}
check "R1 at the same instant only one account gets online" "$(race_online_online "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R2 a confirmation in flight keeps the other account offline" "$(race_confirm_then_online "$MIG")" "1|*vehicle_in_use_elsewhere*"
check "R3 going online in flight keeps the plate unconfirmed" "$(race_online_then_confirm "$MIG")" "1|*plate_in_use_elsewhere*"
res=$(race_confirm_confirm "$MIG")
case "$res" in "1|"*vehicle_changed*|"1|"*plate_in_use_elsewhere*) echo "ok R4 two confirmations at once: one is effective" ;; *) echo "FAIL R4 two confirmations at once: one is effective: $res"; failed=1 ;; esac
check "R5 a document verified during the decision makes it stale" "$(race_document_review "$MIG")" "pending|*vehicle_changed*"

nolock="$(mktemp)"
sed '/PERFORM pg_advisory_xact_lock(hashtextextended(.vehicle_plate_online:/d' "$MIG" > "$nolock"
if cmp -s "$MIG" "$nolock"; then echo "FAIL R6: the edit changed nothing"; failed=1
else
  check "R6 without the plate lock, R1 lets both online" "$(race_online_online "$nolock")" "2|*"
  check "R6 without the plate lock, R2 lets both online" "$(race_confirm_then_online "$nolock")" "2|*"
  check "R6 without the plate lock, R4 confirms both" "$(race_confirm_confirm "$nolock")" "2|*"
fi
rm -f "$nolock"
noshare="$(mktemp)"
sed 's/^     FOR SHARE;$/     ;/' "$MIG" > "$noshare"
if cmp -s "$MIG" "$noshare"; then echo "FAIL R6: the documents edit changed nothing"; failed=1
else
  check "R6 without the documents' lock, R5 approves on the old card" "$(race_document_review "$noshare")" "approved|*success*"
fi
rm -f "$noshare"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
```

- [x] **Step 3: `supabase/tests/00729/reapply.sh`** — after the apps used the migration (a vehicle added and approved, a document uploaded before a vehicle), a second application changes no row of `vehicles`, `driver_documents` or `admin_actions`; the control without the first-application guard removes the added vehicle:

```bash
#!/usr/bin/env bash
# Applying 00729 a second time, after the apps and the panel used it, changes no row: the backfill
# runs on the first application only. Then the control: the same against a copy without that
# guard must change rows (a vehicle added after the first application gets removed), so the first
# result comes from the guard.
#   supabase/tests/00729/reapply.sh supabase/migrations/00729_multi_vehicle_drivers.sql
set -u
export PGCLIENTENCODING=UTF8 LC_MESSAGES=C
DIR="$(cd "$(dirname "$0")" && pwd)"
MIG="${1:?usage: reapply.sh <migration file>}"
BIN="${PGBIN:-/usr/lib/postgresql/16/bin}"
CONN=(-h "${PGHOST:-127.0.0.1}" -p "${PGPORT:-5433}" -U "${PGUSER:-pgtest}")
DB="rehearsal_00729_reapply"
db() { "$BIN/psql" "${CONN[@]}" -d "$DB" -qAt -v ON_ERROR_STOP=1 "$@"; }
snapshot() {
  db -c "SELECT md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.vehicles t), ''))
            || md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.driver_documents t), ''))
            || md5(coalesce((SELECT string_agg(t::text, ',' ORDER BY t.id) FROM public.admin_actions t), ''))"
}
run() {  # $1 migration file; prints "same" or "changed: <vehicle 101 after>"
  "$BIN/psql" "${CONN[@]}" -d postgres -qAt -v ON_ERROR_STOP=1 \
    -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" -c "CREATE DATABASE \"$DB\"" >/dev/null || { echo "could not create $DB"; exit 2; }
  db -f "$DIR/scaffold.sql" >/dev/null || { echo "scaffold failed"; exit 2; }
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "first application failed"; exit 2; }
  # What happens after the first application: Daniel (approved) adds an auto, which waits for its
  # review; an operator approves it (not chosen); Dana uploads a vehicle photo before she has a
  # vehicle; Diego's shared plate stays unconfirmed.
  db -c "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000011', true);
         INSERT INTO public.vehicles (id, driver_id, type, plate_number) VALUES
           ('c0000000-0000-4000-8000-000000000101', 'b0000000-0000-4000-8000-000000000001', 'auto', 'K101101');
         INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name, vehicle_id) VALUES
           ('b0000000-0000-4000-8000-000000000001', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_photo/9-a.jpg', 'a.jpg', 'c0000000-0000-4000-8000-000000000101'),
           ('b0000000-0000-4000-8000-000000000001', 'vehicle_registration', 'driver-docs/b0000000-0000-4000-8000-000000000001/vehicle_registration/9-c.jpg', 'c.jpg', 'c0000000-0000-4000-8000-000000000101');
         COMMIT;" >/dev/null || { echo "could not add the auto"; exit 2; }
  local tok; tok=$(db -c "SELECT public._vehicle_review_token('c0000000-0000-4000-8000-000000000101')")
  db -c "BEGIN; SET LOCAL ROLE authenticated; SELECT set_config('request.jwt.claim.sub', 'a0000000-0000-4000-8000-000000000002', true);
         SELECT public.ops_review_vehicle('c0000000-0000-4000-8000-000000000101', 'approve', '$tok'); COMMIT;" >/dev/null || { echo "could not approve"; exit 2; }
  db -c "INSERT INTO public.driver_documents (driver_id, document_type, storage_path, file_name) VALUES
           ('b0000000-0000-4000-8000-000000000009', 'vehicle_photo', 'driver-docs/b0000000-0000-4000-8000-000000000009/vehicle_photo/1-x.jpg', 'x.jpg');" >/dev/null \
    || { echo "could not add Dana's photo"; exit 2; }
  local before after
  before=$(snapshot)
  db -1 -c "SET SESSION AUTHORIZATION postgres" -f "$1" >/dev/null || { echo "second application failed"; exit 2; }
  after=$(snapshot)
  if [ "$before" = "$after" ]; then echo "same"
  else echo "changed: $(db -c "SELECT review_status || ' removed=' || coalesce(removed_at::text, 'no') FROM public.vehicles WHERE id = 'c0000000-0000-4000-8000-000000000101'")"; fi
}

failed=0
res=$(run "$MIG")
case "$res" in same) echo "ok A1 a second application changes no row" ;; *) echo "FAIL A1 a second application changes no row: $res"; failed=1 ;; esac

edited="$(mktemp)"
sed "s/IF current_setting('tricigo.m00729_backfill', true) IS DISTINCT FROM 'run' THEN/IF false THEN/" "$MIG" > "$edited"
if cmp -s "$MIG" "$edited"; then echo "FAIL A2: the edit changed nothing"; failed=1
else
  res=$(run "$edited")
  case "$res" in "changed: approved removed="2*) echo "ok A2 without the guard, the added auto gets removed" ;; *) echo "FAIL A2 without the guard, the added auto gets removed: $res"; failed=1 ;; esac
fi
rm -f "$edited"
"$BIN/psql" "${CONN[@]}" -d postgres -qAt -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)" >/dev/null 2>&1
exit $failed
```

- [x] **Step 4: Run them.** `negative.sh` → 12 `ok`; `race.sh` → `ok` R1 to R5 and four `ok R6`; `reapply.sh` → `ok A1`, `ok A2`; each exit 0.
- [x] **Step 5: Commit** `test(db): 00729 self-checks, plate races and a second application`.

### Task 4: Shared packages

- [x] **Step 1: Types.** `packages/types/src/vehicle.ts`: `export type VehicleReviewStatus = 'pending' | 'approved' | 'rejected'`; `Vehicle` gains optional `review_status?`, `review_reason?: string | null`, `reviewed_at?: string | null`, `removed_at?: string | null`, `has_plate?: boolean`, `plate_key?: string | null`. Optional, so `registerVehicle`'s `Omit<Vehicle, …>` callers compile unchanged and rows read before 00729 type-check. `DriverDocument` gains `vehicle_id?: string | null`.
- [x] **Step 2: Plate rules in `@tricigo/utils`** (`validation.ts`), the same as the SQL: `isPlaceholderPlate(plate)` (the two anchored patterns plus `SINCHAPA`/`SINPLACA`, on `plateKey(plate)`), `NO_PLATE_TEXT = 'Sin chapa'`, `vehicleCanHaveNoPlate(type)` (moto, triciclo), `MAX_VEHICLES_PER_DRIVER = 3`. Tests first (red, then green): `X12345`, `P123456`, `P00000`, `x-123 45`, `M111111`, `B 777 777` and `sin chapa` are fillers; `P123450`, `A372819`, `C556071`, `T12345A` are not.
- [x] **Step 3: `driver.service.ts`.** Tests first in `__tests__/driver.test.ts`, then:
  - `DRIVER_GUARD_CODES` adds `vehicle_limit`, `vehicle_removed`, `vehicle_plate_placeholder`, `vehicle_plate_required`, `vehicle_add_while_suspended`, `vehicle_change_while_online`, `vehicle_not_approved`, `vehicle_in_use_elsewhere`, `document_vehicle_not_own`, `vehicle_not_found`, `driver_online`, `driver_on_ride`;
  - `getVehicles(driverId)`: the driver's vehicles not removed, chosen first, then oldest first. If the column does not exist yet (`42703`, 00729 not applied), falls back to `[getVehicle()]`;
  - `setCurrentVehicle(vehicleId)` → `rpc('set_current_vehicle', { p_vehicle_id })`; `removeVehicle(vehicleId)` → `rpc('remove_my_vehicle', …)`; both turn a DETAIL code into an `AppError` (`driverGuardError`), and a missing function (`PGRST202`) into `AppError('VEHICLES_UNAVAILABLE')`;
  - `registerVehicle` accepts `has_plate?`; `updateVehicle` accepts `has_plate?`; when PostgREST does not know the column (`PGRST204` naming `has_plate`), they retry without it, as `createRide` does with its notes;
  - `uploadDocument(…, vehicleId?: string)` sends `vehicle_id` when given, with the same `PGRST204` retry;
  - `setOnlineStatus`: the write's error goes through `driverGuardError` before `throw`, so `vehicle_not_approved` and `vehicle_in_use_elsewhere` reach the toast as their Spanish text. `getVehicle` does not change (it already returns the chosen vehicle).
- [x] **Step 4: Run** `pnpm --filter @tricigo/utils test` and `pnpm --filter @tricigo/api test`.
- [x] **Step 5: Commit** `feat(api): vehicle list, choice and removal for drivers`.

### Task 5: Driver app

Every screen that shows vehicles refreshes on focus (`useRefreshOnFocus`, the stale-on-mount rule).

- [x] **Step 1: "Mis vehículos"** (`app/profile/vehicles.tsx`). Each card: type, make, model, color, plate or "Sin chapa", status chip ("Aprobado", "En revisión", "Rechazado: <motivo>"), and "Trabajas con este" on the chosen one. Actions: "Trabajar con este" (approved, not chosen; disabled online or with a trip, with the reason), "Editar" (`/profile/edit-vehicle?vehicleId=`), "Carga" (`/profile/cargo-settings?vehicleId=`), "Eliminar" with an `Alert` ("¿Eliminar este vehículo? Ya no podrás trabajar con él. Los viajes que hiciste con él no cambian."). "Agregar vehículo" hides at 3 and shows "Puedes tener hasta 3 vehículos.". Errors show the server's text (`getErrorMessage`).
- [x] **Step 2: "Agregar vehículo"** (`app/profile/add-vehicle.tsx`), only for an approved or suspended driver: the vehicle fields of `edit-vehicle` (type, make, model, year, color, plate with "Mi vehículo no tiene chapa" for a moto or triciclo, capacity), then the documents: vehicle photo, circulación ("Circulación o factura de compra" without a plate) and the operating license (optional). "Enviar a revisión" registers the vehicle (`is_active: false`) and uploads each document with its `vehicleId`; if an upload fails, the screen keeps the vehicle and retries only the missing documents. On success: "Tu vehículo quedó en revisión. Te avisaremos cuando lo aprobemos." and back to "Mis vehículos". The plate is validated with `isValidPlateNumber` and `!isPlaceholderPlate`.
- [x] **Step 3: The forms.** `onboarding/vehicle-info.tsx` and `profile/edit-vehicle.tsx`: the "Mi vehículo no tiene chapa" checkbox (moto, triciclo), the placeholder `P123456` removed, the hint "Escribe la chapa tal como aparece en la circulación" (`onboarding.error_plate_invalid` and `onboarding.plate_hint`), and filler plates refused in the app. `edit-vehicle` and `cargo-settings` take `vehicleId` (default: the chosen vehicle). The confirmation before a type or plate change says "Este vehículo volverá a revisión. Mientras tanto no podrás trabajar con él."
- [x] **Step 4: Profile and home.** `(tabs)/profile.tsx`: the row "Mi vehículo" becomes "Mis vehículos" (`/profile/vehicles`); `profile/vehicle.tsx` becomes a redirect to it. The home sheet, next to "Conectarme": "Trabajas con: Moto · ABC123" ("Sin chapa" without a plate) and "Cambiar" while offline (opens "Mis vehículos"); online, the line without "Cambiar". `handleToggleOnline`: `driver_has_no_active_vehicle` now says "Elige en «Mis vehículos» el vehículo con el que trabajas.".
- [x] **Step 5: The cached vehicle.** `useDriverRide.ts` exports `invalidateCachedVehicle()`; "Mis vehículos" calls it after choosing, editing or removing, so the next accept broadcasts the vehicle chosen now (the passenger reads `rides.vehicle_id` anyway, since delivery 1).
- [x] **Step 6: i18n** (`driver.json`, es/en/pt): the `vehicles.*` keys and the changed onboarding keys, Spanish in tuteo (`copyTuteo.test.ts` reads them).
- [x] **Step 7: Tests.** Screen tests with `@tricigo/screen-test` for "Mis vehículos" (chosen first, "Agregar" hidden at 3, choose online disabled, remove asks first) and the add flow (a filler plate is refused; without a plate the circulación label changes). `pnpm --filter driver test`.
- [x] **Step 8: Commit** `feat(driver): my vehicles, add a vehicle and choose the one you work with`.

### Task 6: Admin panel

- [x] **Step 1: `vehicle-review.service.ts`** (`@tricigo/api`): `getQueue()` and `getDriverVehicles(driverId)` call `ops_vehicles` through `callOpsRpc` (`VEHICLES_UNAVAILABLE` when it does not exist); `review(card, decision, reason?)` calls `ops_review_vehicle` with the card's `review_token`. Tests first.
- [x] **Step 2: The queue** (`app/vehicle-review/page.tsx`, "Vehículos en revisión"): one card per vehicle (`VehicleReviewCard`) with the driver (name, phone, status, link), the vehicle, its documents (signed in one request with `getDocumentUrls`), the license on file, badges "Chapa repetida" (other accounts with the plate, each linked) and "Confirmar chapa", and "Aprobar" / "Rechazar" (reason required, shown to the driver). After an action, or on `vehicle_changed`, the list reloads.
- [x] **Step 3: Access.** `/vehicle-review` in `OPERATOR_ROUTES` (admins open everything; marketing does not); its test goes from 21 to 22 routes. A sidebar entry in the drivers group and its breadcrumb.
- [x] **Step 4: Driver detail.** The single "Vehículo" card becomes "Vehículos": `getDriverVehicles`, the chosen one first, the removed ones folded ("Eliminados (n)"), each with its status, documents and the same review actions when it is pending. If `ops_vehicles` is not there yet, the old card.
- [x] **Step 5: Errors.** `opsErrors.ts` adds `vehicle_not_found`, `vehicle_changed` (also in `STALE_CODES`), `driver_in_review`, `vehicle_documents_missing`, `plate_in_use_elsewhere` ("Otra cuenta está conectada ahora con esa chapa. Confírmala cuando se desconecte."), `invalid_decision`, `VEHICLES_UNAVAILABLE`, with their `admin.json` texts in es/en/pt. The card shows, for each other account with the plate, whether it is online now.
- [x] **Step 6: Live fleet.** `getOnlineFleet`'s vehicle cache keeps an entry 60 s (it kept it until reload, so a driver who changed vehicle showed the old one).
- [x] **Step 7: Commit** `feat(admin): vehicle review queue and every vehicle on the driver page`.

### Task 7: Whole-repo checks

- [x] **Step 1:** `pnpm check-types`, `pnpm test`, `pnpm lint`, `pnpm check:migration-grants` (00729 creates `vehicle_review_notes`, with its GRANTs), `pnpm review:areas` (it lists access, dispatch, money and schema; not native).
- [x] **Step 2: Native fingerprint.** `npx @expo/fingerprint` on `apps/driver` against `origin/master`: same hash (no new native module). If it changes, stop and ask before going on.
- [ ] **Step 3: Area reviewers** (`reviewer-schema`, `reviewer-access`, `reviewer-dispatch`, `reviewer-money`: done, see "Implementation notes"), then `cross-review-tricigo`. Fix and re-run until each comes back clean; record the results at the end of this plan.

### Task 8: Rehearsal in prod, rolled back

- [ ] **Step 1: The probe** (one `execute_sql`, all inside a `DO` that ends in `RAISE EXCEPTION` with the results, so nothing stays): read the migration text from the commit with `net.http_get` (`raw.githubusercontent.com`, the branch's sha), check its md5 against the file's, `EXECUTE` it, and then, as the QA accounts (QA Moto `2cde9fb0…` / user `defc7431…`, QA Auto `2d148ee0…` / user `49d106b1…`, an active admin read from `users`):
  - the backfill numbers (removed, approved, "Sin chapa", unconfirmed shared plates) against query (e);
  - QA Moto adds an auto with QA Auto's plate: pending, not chosen; QA Auto's user gets the plate notice (in `net.http_request_queue`);
  - without documents the approval is `vehicle_documents_missing`; with them the admin approves it;
  - QA Moto chooses the auto: his pending offers expire; `find_best_drivers` (its live signature, read at probe time) returns him for an `auto_standard` ride and not for a `moto_standard` one at his position;
  - QA Auto online with a confirmed plate: QA Moto going online with the auto is `vehicle_in_use_elsewhere`; with QA Moto online on the auto before its plate is confirmed, the confirmation is `plate_in_use_elsewhere`;
  - a second `EXECUTE` of the migration changes no row (the md5 of `vehicles`, `driver_documents` and `admin_actions` before and after);
  - QA Moto chooses the moto again and goes online.
- [ ] **Step 2: Run it and read the result.** Every line as expected, and afterwards the three md5 of query (b) unchanged (nothing stayed).

### Task 9: PR, apply, merge, document

- [ ] **Step 1: Push and open the PR** (Eduardo's OK for the push), with the template complete: the prod measurements of Task 0, the rehearsal outputs, the `Cross-review:` line, "Migración: 00729 sin aplicar; se aplica antes del merge".
- [ ] **Step 2: Apply 00729** (Eduardo's OK for this migration) with `apply_migration` named `00729_multi_vehicle_drivers`, so the registry has it by name (CLAUDE.md, `docs/review/schema.md`). Its query is the `DO` of 00671–00686: read the file of the commit to merge with `net.http_get` (a call before), check its md5 against the file's, and `EXECUTE` it only if it matches, which avoids copying 1100 lines by hand. Then verify by object: the three md5 of the self-check, the triggers enabled, the grants, and the entry in `supabase_migrations.schema_migrations`.
- [ ] **Step 3: CLAUDE.md**, on the same branch: a section "Conductores con varios vehículos (00729)" with the rules a future migration must keep (the three bodies and their `-- 00729` blocks, the invariant, `app.vehicles_internal`, the lock order, the plate rule shared with `@tricigo/utils`).
- [ ] **Step 4: Merge** (Eduardo's OK for this PR). It deploys the panel.
- [ ] **Step 5: Driver OTA** (Eduardo's OK), then the FAQ, the guide and the pinned message.

## Implementation notes

The migration file is the reference; the SQL of Task 2 is the draft the plan review approved. What changed while implementing and reviewing it:

### Driver app and panel (Tasks 5 and 6)

- The screens set the cached vehicle (`setCachedVehicle(vehicle | null)` in `useDriverRide.ts`) instead of the `invalidateCachedVehicle()` of Task 5, Step 5: after choosing, editing or removing they know which vehicle is chosen now.
- "Agregar vehículo" remembers what it registered, so a retry registers nothing new and uploads only the documents that are missing. "Editar" warns about a review only for a change of type or of the plate it would save, and refuses that change on the chosen vehicle online or during a trip before uploading anything.
- `updateVehicleCargo` turns the guard's codes into their Spanish text, like the other vehicle writes.
- `driverService.getVehicles` reads the reason of each rejected vehicle from `vehicle_review_notes` (see the access findings) and fills `review_reason`; without it the card says "Rechazado".

### Area reviewers (Task 7, Step 3)

`pnpm review:areas` lists access, dispatch, money and schema; not native (no native file changed, and the fingerprint is unchanged). One read-only reviewer per area, on commit `76f81ff1`. Each fix has a rehearsal check that fails without it:

- **Schema.**
  - Applying takes `ACCESS EXCLUSIVE` on `vehicles` and `driver_documents` while dispatch reads them. `SET lock_timeout = '500ms'` (half of `deadlock_timeout`) makes the migration yield instead of blocking the apps (the 00668 pattern; see "Order of release").
  - Section 0 checked the guard's md5 with `NOT IN`, which a missing function (NULL) passes: now `IS NULL OR NOT IN`.
  - An app before 00729 cannot leave "Sin chapa" in its form and retypes the filler; the guard compared the plate text and sent an approved vehicle to review for a change of color. It compares the effective plate now (none without a plate). T8g.
  - A driver put back in review by a direct write could change the type or plate of a vehicle approved before and keep it approved. It goes back to review now, and approving the driver again approves only the vehicle he works with. T17.
  - Deleting a vehicle with SQL sets its documents' `vehicle_id` to NULL, and the document trigger then moved them to another vehicle. It fills the vehicle only on INSERT now. T16.
  - The invariant refused every write of a suspended driver whose chosen vehicle was in a 00650 re-review. It holds for approved drivers now; rejecting a vehicle also un-chooses it, so approving the driver again cannot approve it with him. T19.
- **Dispatch (P2) and money (P3): a Moto Deportiva pilot could work with an auto.** He chose an approved auto and went online; `_moto_deportiva_raw_status` (00679) said "available", but Moto Deportiva goes only to motos and a pilot gets no other offer. `set_current_vehicle` refuses it (`pilot_needs_moto`), approving a pilot's non-moto does not choose it, and the push says why. T18. The money reviewer found nothing else: the migration writes only `vehicles`, `driver_documents`, `ride_offers` (pending to expired) and `admin_actions`, and the approval bonus (00691) is unchanged, checked with a copy of its sequence around the 00729 triggers.
- **Access.**
  - P2: the rejection reason and the reviewer's id were columns of `vehicles`, which a passenger reads for any of his rides (`v_select`, 00713). They are in `vehicle_review_notes` now: only the vehicle's driver reads them, no client writes them, `service_role` has CRUD. `ops_review_vehicle` writes the note and `ops_vehicles` shows it while the vehicle is rejected. The self-check aborts if the table opens to clients or the columns come back (N13, N14). T20.
  - P3: a client inserting a vehicle for another driver got that driver's state from the guard's error (suspended, three vehicles) and took his profile's lock, because row-level security checks an insert after the BEFORE triggers. The guard stops first now: the insert is left to RLS, an update is refused (`vehicle_owner_locked`). T21.
  - P3: approving a driver confirmed his plate even when another account had it, which the backfill does not do. The queue shows it to confirm now. T22.
  - `ops_vehicles` orders the license by `uploaded_at DESC, id DESC`, like the token.

### Accepted limits found while implementing and reviewing

- Choosing a vehicle and accepting an offer at the same instant cannot both succeed for the same driver: choosing requires being offline and accepting requires being online.
- The driver page's "Documentos" section shows the newest document of each type across all his vehicles; each vehicle's own documents are under "Vehículos".
- A passenger of a ride still reads the vehicle's `review_status`, `reviewed_at`, `has_plate` and `plate_key` (00713): states, no text, and he already saw the plate.
- The review token includes removed vehicles of other accounts with the same plate: a removal there makes the card stale, and the panel reloads it.
- A note stays in `vehicle_review_notes` after the vehicle is approved again; it is shown only while the vehicle is rejected.

### The rehearsal now

RED 27 failures (the 20 of before and T16 to T22); GREEN, applied twice; CRLF; `negative.sh` 14; `race.sh` R1 to R6; `reapply.sh` A1 and A2. vitest: `@tricigo/api` 2533 (one timeout under load that passes alone), driver screens 54, admin screens 22.

## Plan review

Work id `multi-vehicle-2-plan` (`cross-plan-tricigo`: Claude Code wrote the plan, Codex reviews it).

- **Round 1 (2026-12-09): BLOQUEADO**, three blockers and one reservation. Each was checked against the plan's SQL and reproduced locally before the fix:
  - **B1.** A second application of the migration removed the vehicles added after the first one: the backfill marked every inactive row as removed. Fixed: the backfill runs on the first application only (`tricigo.m00729_backfill`, set from whether `vehicles.review_status` existed). `reapply.sh` A1 checks that a second application changes no row; A2 shows the check fails without the guard.
  - **B2.** Confirming a plate while both accounts were online left two accounts online with it: the lock and the check ran only when going online. Fixed: `_plate_online_elsewhere` (the per-plate lock and the check) is called when going online, by `ops_review_vehicle` before a confirmation (`plate_in_use_elsewhere`), and by `vehicles_after_write` for any other writer (`vehicle_in_use_elsewhere`). Tests T7f–g; `race.sh` R2 and R3, with the control R4.
  - **B3.** A review bound to status and plate approved a type change the reviewer had not seen. Fixed: the decision is bound to the card's `review_token` (the vehicle row, its documents and the driver's license). Tests T5k–m.
  - **R1.** The apply has to register the migration by its name: Task 9 uses `apply_migration` named `00729_multi_vehicle_drivers`.
  - Same class elsewhere: the driver-approval path approves the vehicle as it is at the click (it was so before 00729; listed under accepted limits); every other path that can make a confirmed plate effective goes through `_plate_online_elsewhere`; no other step of the migration changes rows on a second application (A1).
- **Round 2 (2026-12-09): FIX_NAO_CONFIRMADO.** B1 confirmed. Two points left, fixed in the plan without a third round (as the skill says for a plan), each with a test that fails without the fix:
  - **B2:** the plan had no test of two confirmations of the same plate at the same instant on two online accounts. Added `race.sh` R4 (one confirmation is effective, the other is refused) and its control in R6 (without the plate lock both are effective). The review now takes the plate's lock before reading the card, so the second confirmation reads the first one's commit.
  - **B3:** the token covered the documents' id, type and path and only the license's id, so a verification, a rejection or a license replaced in place by another reviewer left it unchanged, and nothing serialized such a change with the decision. The token now covers every field of the documents and of the license, and the vehicles of other accounts with the same plate; the review locks the documents and licenses `FOR SHARE` and takes the plate's lock before reading the card, and every write of a plate takes that lock too. Tests T5n–p, `race.sh` R5 and its control in R6.
  - All the rehearsal scripts pass again (RED 20 failures; GREEN twice; CRLF; `negative.sh` 12; `race.sh` R1–R6; `reapply.sh` A1–A2).
