# Multi-vehicle drivers, deliveries 2 and 3: the driver chooses his vehicle — Implementation Plan

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax. Work in the worktree of `feat/multi-vehicle-2`. Push, merge, applying the migration in prod and the OTA each need Eduardo's OK for that step.

**Goal:** a driver keeps up to three vehicles, each reviewed on its own, and chooses the one he works with. A vehicle with a real plate is online in one account at a time; motos and triciclos can be registered "Sin chapa".

**Spec:** `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (Jira TG-6). Delivery 1 (`00713_vehicle_on_ride`, #1311) is merged and **not applied in prod yet**: this plan needs it applied first (Task 0).

**Two stacked PRs for deliveries 2 and 3.** The server change alone gives the driver nothing to use, and the screens alone cannot save anything, so they were written as one branch (Luis Manuel, 2026-12-09: as few PRs as the rules allow). Its cross-review could not cover 60 files and 648k characters of diff in one round (twice the reviewer stopped with the review incomplete), so it was split the same day: PR 1, the server (`supabase/`, `packages/api`, `packages/types`, the plate rules of `packages/utils`, these docs), and PR 2 on top of it, the apps (`apps/driver`, `apps/admin`, `packages/i18n`, the panel routes). They merge one after the other. The spec's "Deliveries" section is updated in PR 1.

**Architecture:** `vehicles.is_active` keeps its meaning for every reader: the vehicle the driver works with, now called his *chosen vehicle*. Dispatch (`find_best_drivers`, `dispatch_ride`, `accept_ride_v2`, `_driver_can_serve_ride`, `admin_ride_assist_candidates`, `find_nearby_vehicles`, `notify_offline_drivers_for_searching_rides`) already reads "the active vehicle" and is **not touched**. What changes is who can make a vehicle active: for an approved or suspended driver it is always one vehicle, and an approved one, enforced by a unique index, the rewritten vehicle guard and a check after every write of `vehicles`. One migration, `00745_multi_vehicle_drivers.sql`; the apps and the panel are JS only (OTA for the driver app, the deploy for the panel).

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
- **Approving a driver approves his vehicle as it is at that moment.** Before approval the driver can still edit it (as before 00745), so a change made while the reviewer looks at the profile is approved with it. The same race existed before 00745, when the approval accepted the active vehicle implicitly; `ops_set_driver_status` binds only the profile status (00672).

## Verification commands for the reviewer

```bash
cd C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-2
# 00745 is free: master's top and every open PR's migrations.
git fetch -q origin master && git ls-tree origin/master supabase/migrations/ | awk -F'\t' '{print $2}' | sort -r | head -3
for pr in $(gh pr list --state open --limit 100 --json number --jq '.[].number'); do gh pr view $pr --json files --jq '.files[].path' | grep supabase/migrations; done | sort | tail -5
# Nothing in master after 00713, nor in an open PR, redefines the three bodies 00745 patches or rewrites.
grep -lE "tg_driver_profiles_protect_admin_fields|tg_vehicles_client_guard|_reclaim_released_ride" supabase/migrations/007[1-3]*.sql
# The vehicles policies in git: one UPDATE policy (v_update); the self-check counts it.
grep -nE "POLICY[^;]*ON (public\.)?vehicles" supabase/migrations/*.sql
# Where the online gate sits in the profile guard: above every bypass (00491), which is where 00745 adds its check.
grep -n "driver_has_no_active_vehicle_for_online\|is_admin() OR public._ops_acting_on\|auth.uid() IS NULL" supabase/migrations/00672_operator_driver_onboarding.sql | head
# Every reader of the active vehicle (unchanged on purpose).
grep -rn "is_active', true)\|is_active = true\|v.is_active" packages/api/src apps --include=*.ts --include=*.tsx | grep -i vehic | head -30
```

```sql
-- Prod, read only (MCP execute_sql). Each must give what the comment says.
-- (a) No driver with two active vehicles (the migration stops if one appears).
SELECT driver_id, count(*) FROM vehicles WHERE is_active GROUP BY 1 HAVING count(*) > 1;            -- 0 rows
-- (b) The three bodies 00745 rewrites or patches are the ones of git.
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
-- (f) Moto Deportiva pilots whose chosen vehicle is not a moto (added after the third code review).
--     One online stops the migration; one offline cannot go online until he chooses a moto.
SELECT mp.driver_profile_id, dp.is_online, v.type FROM moto_deportiva_pilots mp
  JOIN driver_profiles dp ON dp.id = mp.driver_profile_id
  LEFT JOIN vehicles v ON v.driver_id = dp.id AND v.is_active
 WHERE v.type IS DISTINCT FROM 'moto';                                                              -- 0 rows, or a decision for each
```

## Files

- Create: `supabase/migrations/00745_multi_vehicle_drivers.sql` (Task 2).
- Create: `supabase/tests/00745/run.sh` (copy of `_template/run.sh`), `scaffold.sql`, `tests.sql`, `negative.sh`, `race.sh`, `reapply.sh` (Tasks 1 and 3).
- Modify: `packages/types/src/vehicle.ts`, `packages/types/src/driver.ts` (Task 4).
- Modify: `packages/utils/src/validation.ts` and its test (Task 4).
- Modify: `packages/api/src/services/driver.service.ts`, `packages/api/src/services/__tests__/driver.test.ts`; create `packages/api/src/services/vehicle-review.service.ts` and its test; modify `packages/api/src/index.ts`; modify `packages/api/src/services/admin.service.ts` (fleet cache TTL) (Tasks 4 and 6).
- Driver app (Task 5): create `apps/driver/app/profile/vehicles.tsx`, `apps/driver/app/profile/add-vehicle.tsx`; modify `apps/driver/app/profile/vehicle.tsx` (redirect), `profile/edit-vehicle.tsx`, `profile/cargo-settings.tsx`, `onboarding/vehicle-info.tsx`, `(tabs)/profile.tsx`, `(tabs)/index.tsx`, `src/components/HomeBottomSheet.tsx`, `src/hooks/useDriverRide.ts`; i18n `packages/i18n/src/locales/{es,en,pt}/driver.json`.
- Admin panel (Task 6): create `apps/admin/src/app/vehicle-review/page.tsx` and `apps/admin/src/components/vehicles/VehicleReviewCard.tsx`; modify `apps/admin/src/app/drivers/[id]/page.tsx`, `apps/admin/src/components/layout/Sidebar.tsx` (or wherever `NAV_GROUPS` lives), `apps/admin/src/lib/opsErrors.ts`, `packages/utils/src/adminPanelAccess.ts` and its test, `packages/i18n/src/locales/{es,en,pt}/admin.json`.
- Modify: `docs/superpowers/specs/2026-11-26-multi-vehicle-drivers-design.md` (deliveries 2 and 3 ship together; the decisions above), `CLAUDE.md` (Task 9).

## Order of release

1. Delivery 1 in prod (Eduardo's OK for each): rehearsal in prod of 00713, apply 00713, redeploy `broadcast-emergency`, passenger OTA. State on 2026-12-11: `rides.vehicle_id` and `ride_offers.vehicle_id` answer in prod (a read with the publishable key; confirm 00713 with query (d) before 00745). `broadcast-emergency` runs v26, deployed from the TG-78 branch (#1457), which contains delivery 1's change (`846a5ed4`): it is not redeployed from master until #1457 merges, or TG-78's fix is lost.
2. 00745: rehearsal in prod (Task 8), then apply (OK) at a quiet hour, right before the merge. It yields its locks after 500 ms (55P03) or loses a deadlock (40P01) instead of blocking the apps: re-run it. With 00745 applied and the panel not deployed yet, the old panel and the installed apps read `is_active` as before, but the old panel has no vehicle queue: a vehicle a driver sends back to review waits with nobody to approve it, so the merge follows the apply.
3. Merge (OK for each) PR 1 and then PR 2, one right after the other: PR 2 deploys the panel with the vehicle queue.
4. Driver OTA for the store runtime (1.8.x) after `@expo/fingerprint` confirms no native change (Task 7).
5. FAQ (TG-32), the driver guide and the pinned message of the drivers' group: "¿Puedo tener más de un vehículo?" → yes, up to 3.

### Task 0: Preflight

- [x] **Step 1: Worktree and branch.** `git -C C:/SENORES/TriciGo-actual/.claude/worktrees/multi-vehicle-2 status -sb` shows `feat/multi-vehicle-2`, created from `origin/master`. Before the first commit, `git merge --ff-only origin/master` if master moved (no review has happened yet, so updating the base is free; after the cross-review, master is merged in, never rebased).
- [x] **Step 2: 00745 is still free.** The first verification command. Written as 00729 on 2026-12-09 (master's top was 00727, the open PRs reached 00728); renumbered to 00745 on 2026-12-10, when master had taken 00729 (#1405) and the open PRs reached 00739.
- [x] **Step 3: Delivery 1 is applied in prod** (query (d)). If not, stop: the migration refuses with "00713 is not applied". On 2026-12-12 (d) gave `true, true, true` (`_vehicle_serves_ride`, `rides.vehicle_id`, `ride_offers.vehicle_id`).
- [x] **Step 4: The prod measurements** (queries (a), (b), (c), (e), (f)), written into the PR description. (b) has to give exactly the three md5 of the comments; if it does not, re-capture the live body into the scaffold and rewrite the patch before going on. On 2026-12-12, from the SQL Editor (the CLI's direct Postgres connection does not get through from Luis's network, so the six queries went as one SELECT):
  - (a) no driver with two active vehicles;
  - (b) `tg_vehicles_client_guard` `e73b942b…`, `tg_driver_profiles_protect_admin_fields` `eb950c28…`, `_reclaim_released_ride` `638c9028…`: the three of git;
  - (c) `v_admin_select r`, `v_insert a`, `v_select r`, `v_update w`;
  - (e) 699 vehicles: 16 will be removed, 663 approved, 128 become "Sin chapa";
  - (f) one pilot, whose chosen vehicle is a moto.

  The same day, 00745 was still free (only #1459 has it; master's top is 00741, the open PRs reach 00744), and neither the migrations master added since the fork (00725, 00737) nor the open PRs (#1434, #1441, #1442, #1444) touch the three bodies.
- [x] **Step 5: Dependencies.** `pnpm install --frozen-lockfile` once per worktree; `git checkout HEAD -- pnpm-lock.yaml` if it moved.
- [x] **Step 6: Where the rehearsal runs.** WSL Ubuntu, Postgres 18 on `127.0.0.1:5433`, user `pgtest`, no PostGIS: the scaffold keeps the location columns as text, since no function the migration touches reads them. The CI runs Postgres 17 (the PostGIS image); the scaffold works on both. On 2026-12-09 the rehearsal ran from the repository: RED 20 failures, GREEN twice, CRLF, `negative.sh` 12, `race.sh` R1–R6, `reapply.sh` A1–A2.

### Task 1: Rehearsal scaffold and failing checks

**Files:** `supabase/tests/00745/{run.sh, scaffold.sql, tests.sql}`.

- [x] **Step 1: Copy the runner.** `cp supabase/tests/_template/run.sh supabase/tests/00745/run.sh`.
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

- [x] **Step 5: Run it without the migration.** `PGBIN=/usr/lib/postgresql/18/bin bash supabase/tests/00745/run.sh none` → exit 1 with 20 `FAIL` lines (T1, T2a–b, T3–T14 and T7f "no migration", T15). T2a and T2b are the risk TG-6 asked about: today the database accepts two active vehicles for one driver.
- [x] **Step 6: Commit** `test(db): rehearsal of 00745, multi-vehicle drivers`.

### Task 2: The migration

> The migration file is the reference. The draft this step had when the plan review approved it
> is in the commit "docs: close the two points the second plan review left open (TG-6)" (`d4df4add`)
> of PR 1; the file differs from it where "Implementation notes" (at the end of this plan) says.

- [x] **Step 1: Write `supabase/migrations/00745_multi_vehicle_drivers.sql`.** Its header lists its sections in order; section 17 holds the self-checks and the md5 of the bodies it writes.

- [x] **Step 2: Run the rehearsal with it.** `bash supabase/tests/00745/run.sh supabase/migrations/00745_multi_vehicle_drivers.sql` → `PASS` (the migration runs twice, the second time as a no-op).
- [x] **Step 3: From a CRLF copy.** `sed 's/$/\r/' <migration> > /tmp/00745_crlf.sql && bash supabase/tests/00745/run.sh /tmp/00745_crlf.sql` → `PASS` (the literals of the patches drop `\r`; section 16 recreates the new bodies without it; the self-check compares the md5 without `\r`).
- [x] **Step 4: Commit** `feat(db): drivers keep up to three vehicles and choose one (00745)`.

### Task 3: Negative tests, the races and the second application

- [x] **Step 1: `supabase/tests/00745/negative.sh`** — every self-check has to refuse the thing it guards.

- [x] **Step 2: `supabase/tests/00745/race.sh`** — two sessions at the same instant: two accounts going online with the same confirmed plate; a confirmation against a driver going online, in both orders; two confirmations of the same plate on two online accounts; a document verified while the review decides. The controls, without the plate lock and without the documents' lock, prove the results come from the locks:

- [x] **Step 3: `supabase/tests/00745/reapply.sh`** — after the apps used the migration (a vehicle added and approved, a document uploaded before a vehicle), a second application changes no row of `vehicles`, `driver_documents` or `admin_actions`; the control without the first-application guard removes the added vehicle:

- [x] **Step 4: Run them.** `negative.sh` → 14 `ok` (12 when written; N13 and N14 came with the access review); `race.sh` → `ok` R1 to R5, R7 to R9 and seven `ok R6` (four when written; R7 to R9 came with the code review); `reapply.sh` → `ok A1`, `ok A2`; each exit 0.
- [x] **Step 5: Commit** `test(db): 00745 self-checks, plate races and a second application`.

### Task 4: Shared packages

- [x] **Step 1: Types.** `packages/types/src/vehicle.ts`: `export type VehicleReviewStatus = 'pending' | 'approved' | 'rejected'`; `Vehicle` gains optional `review_status?`, `review_reason?: string | null`, `reviewed_at?: string | null`, `removed_at?: string | null`, `has_plate?: boolean`, `plate_key?: string | null`. Optional, so `registerVehicle`'s `Omit<Vehicle, …>` callers compile unchanged and rows read before 00745 type-check. `DriverDocument` gains `vehicle_id?: string | null`.
- [x] **Step 2: Plate rules in `@tricigo/utils`** (`validation.ts`), the same as the SQL: `isPlaceholderPlate(plate)` (the two anchored patterns plus `SINCHAPA`/`SINPLACA`, on `plateKey(plate)`), `NO_PLATE_TEXT = 'Sin chapa'`, `vehicleCanHaveNoPlate(type)` (moto, triciclo), `MAX_VEHICLES_PER_DRIVER = 3`. Tests first (red, then green): `X12345`, `P123456`, `P00000`, `x-123 45`, `M111111`, `B 777 777` and `sin chapa` are fillers; `P123450`, `A372819`, `C556071`, `T12345A` are not.
- [x] **Step 3: `driver.service.ts`.** Tests first in `__tests__/driver.test.ts`, then:
  - `DRIVER_GUARD_CODES` adds `vehicle_limit`, `vehicle_removed`, `vehicle_plate_placeholder`, `vehicle_plate_required`, `vehicle_add_while_suspended`, `vehicle_change_while_online`, `vehicle_not_approved`, `vehicle_in_use_elsewhere`, `document_vehicle_not_own`, `vehicle_not_found`, `driver_online`, `driver_on_ride`;
  - `getVehicles(driverId)`: the driver's vehicles not removed, chosen first, then oldest first. If the column does not exist yet (`42703`, 00745 not applied), falls back to `[getVehicle()]`;
  - `setCurrentVehicle(vehicleId)` → `rpc('set_current_vehicle', { p_vehicle_id })`; `removeVehicle(vehicleId)` → `rpc('remove_my_vehicle', …)`; both turn a DETAIL code into an `AppError` (`driverGuardError`), and a missing function (`PGRST202`) into `AppError('VEHICLES_UNAVAILABLE')`;
  - `registerVehicle` accepts `has_plate?`; `updateVehicle` accepts `has_plate?`; when PostgREST does not know the column (`PGRST204` naming `has_plate`), they retry without it, as `createRide` does with its notes;
  - `uploadDocument(…, vehicleId?: string)` sends `vehicle_id` when given, with the same `PGRST204` retry;
  - `setOnlineStatus`: the write's error goes through `driverGuardError` before `throw`, so `vehicle_not_approved` and `vehicle_in_use_elsewhere` reach the toast as their Spanish text. `getVehicle` does not change (it already returns the chosen vehicle).
- [x] **Step 4: Run** `pnpm --filter @tricigo/utils test` and `pnpm --filter @tricigo/api test`.
- [x] **Step 5: Commit** `feat(api): vehicle list, choice and removal for drivers`.

### Task 5: Driver app

Every screen that shows vehicles refreshes on focus (`useRefreshOnFocus`, the stale-on-mount rule).

- [x] **Step 1: "Mis vehículos"** (`app/profile/vehicles.tsx`). Each card: type, make, model, color, plate or "Sin chapa", status chip ("Aprobado", "En revisión", "Rechazado: <motivo>"), and "Trabajas con este" on the chosen one. Actions: "Trabajar con este" (approved, not chosen; disabled online or with a trip, with the reason), "Editar" (`/profile/edit-vehicle?vehicleId=`), "Carga" (`/profile/cargo-settings?vehicleId=`), "Eliminar" with an `Alert` ("¿Eliminar este vehículo? Ya no podrás trabajar con él. Los viajes que hiciste con él no cambian."). "Agregar vehículo" hides at 3 and shows "Puedes tener hasta 3 vehículos.". Errors show the server's text (`getErrorMessage`).
- [x] **Step 2: "Agregar vehículo"** (`app/profile/add-vehicle.tsx`), only for an approved driver (a suspended one cannot add a vehicle: the server refuses it with `vehicle_add_while_suspended`, T3h, and the app sends him to the suspended-account screen): the vehicle fields of `edit-vehicle` (type, make, model, year, color, plate with "Mi vehículo no tiene chapa" for a moto or triciclo, capacity), then the documents: vehicle photo, circulación ("Circulación o factura de compra" without a plate) and the operating license (optional). "Enviar a revisión" registers the vehicle (`is_active: false`) and uploads each document with its `vehicleId`; if an upload fails, the screen keeps the vehicle and retries only the missing documents. On success: "Tu vehículo quedó en revisión. Te avisaremos cuando lo aprobemos." and back to "Mis vehículos". The plate is validated with `isValidPlateNumber` and `!isPlaceholderPlate`.
- [x] **Step 3: The forms.** `onboarding/vehicle-info.tsx` and `profile/edit-vehicle.tsx`: the "Mi vehículo no tiene chapa" checkbox (moto, triciclo), the placeholder `P123456` removed, the hint "Escribe la chapa tal como aparece en la circulación" (`onboarding.error_plate_invalid` and `onboarding.plate_hint`), and filler plates refused in the app. `edit-vehicle` and `cargo-settings` take `vehicleId` (default: the chosen vehicle). The confirmation before a type or plate change says "Este vehículo volverá a revisión. Mientras tanto no podrás trabajar con él."
- [x] **Step 4: Profile and home.** `(tabs)/profile.tsx`: the row "Mi vehículo" becomes "Mis vehículos" (`/profile/vehicles`); `profile/vehicle.tsx` becomes a redirect to it. The home sheet, next to "Conectarme": "Trabajas con: Moto · ABC123" ("Sin chapa" without a plate) and "Cambiar" while offline (opens "Mis vehículos"); online, the line without "Cambiar". `handleToggleOnline`: `driver_has_no_active_vehicle` now says "Elige en «Mis vehículos» el vehículo con el que trabajas.".
- [x] **Step 5: The cached vehicle.** `useDriverRide.ts` exports `invalidateCachedVehicle()`; "Mis vehículos" calls it after choosing, editing or removing, so the next accept broadcasts the vehicle chosen now (the passenger reads `rides.vehicle_id` anyway, since delivery 1).
- [x] **Step 6: i18n** (`driver.json`, es/en/pt): the `vehicles.*` keys and the changed onboarding keys, Spanish in tuteo (`copyTuteo.test.ts` reads them).
- [x] **Step 7: Tests.** Screen tests with `@tricigo/screen-test` for "Mis vehículos" (chosen first, "Agregar" hidden at 3, choose online disabled, remove asks first) and the add flow (a filler plate is refused; without a plate the circulación label changes). `pnpm --filter driver test`.
- [x] **Step 8: Commit** `feat(driver): my vehicles, add a vehicle and choose the one you work with`.

### Task 6: Admin panel

- [x] **Step 1: `vehicle-review.service.ts`** (`@tricigo/api`): `getQueue()` and `getDriverVehicles(driverId)` call `ops_vehicles` through `callOpsRpc` (`VEHICLES_UNAVAILABLE` when it does not exist); `review(card, decision, reason?)` calls `ops_review_vehicle` with the card's `review_token`. Tests first.
- [x] **Step 2: The queue** (`app/vehicle-review/page.tsx`, "Vehículos en revisión"): one card per vehicle (`VehicleReviewCard`) with the driver (name, phone, status, link), the vehicle, its documents (signed in one request with `getDocumentUrls`), the license on file, badges "Chapa repetida" (other accounts with the plate, each linked) and "Confirmar chapa", and "Aprobar" / "Rechazar" (reason required, shown to the driver). After an action, or on `vehicle_changed`, the list reloads.
- [x] **Step 3: Access.** `/vehicle-review` in `OPERATOR_ROUTES` (admins open everything; marketing does not); its test goes from 21 to 22 routes (23 after merging master, which added `/driver-cancellations`). A sidebar entry in the drivers group and its breadcrumb.
- [x] **Step 4: Driver detail.** The single "Vehículo" card becomes "Vehículos": `getDriverVehicles`, the chosen one first, the removed ones folded ("Eliminados (n)"), each with its status, documents and the same review actions when it is pending. If `ops_vehicles` is not there yet, the old card.
- [x] **Step 5: Errors.** `opsErrors.ts` adds `vehicle_not_found`, `vehicle_changed` (also in `STALE_CODES`), `driver_in_review`, `vehicle_documents_missing`, `plate_in_use_elsewhere` ("Otra cuenta está conectada ahora con esa chapa. Confírmala cuando se desconecte."), `invalid_decision`, `VEHICLES_UNAVAILABLE`, with their `admin.json` texts in es/en/pt. The card shows, for each other account with the plate, whether it is online now.
- [x] **Step 6: Live fleet.** `getOnlineFleet`'s vehicle cache keeps an entry 60 s (it kept it until reload, so a driver who changed vehicle showed the old one).
- [x] **Step 7: Commit** `feat(admin): vehicle review queue and every vehicle on the driver page`.

### Task 7: Whole-repo checks

- [x] **Step 1:** `pnpm check-types`, `pnpm test`, `pnpm lint`, `pnpm check:migration-grants` (00745 creates `vehicle_review_notes`, with its GRANTs), `pnpm review:areas` (it lists access, dispatch, money and schema; not native).
- [x] **Step 2: Native fingerprint.** `npx @expo/fingerprint` on `apps/driver` against `origin/master`: same hash (no new native module). If it changes, stop and ask before going on.
- [ ] **Step 3: Area reviewers** (`reviewer-schema`, `reviewer-access`, `reviewer-dispatch`, `reviewer-money`: done, see "Implementation notes"), then `cross-review-tricigo`. Fix and re-run until each comes back clean; record the results at the end of this plan.

### Task 8: Rehearsal in prod, rolled back

- [x] **Step 1: The probe** (one `DO` that ends in `RAISE EXCEPTION` with the results, so nothing stays). The repository is private now, so it cannot read the migration from `raw.githubusercontent.com`: `supabase/tests/00745/make-prod-probe.py` puts the migration text in, with its md5, which the probe checks before it `EXECUTE`s it. `prod-probe-local.sh` runs it on the scaffold (32 checks; the dispatch checks and the push recipient need prod). Then, and then, as the QA accounts (QA Moto `2cde9fb0…` / user `defc7431…`, QA Auto `2d148ee0…` / user `49d106b1…`, an active admin read from `users`):
  - the backfill numbers (removed, approved, "Sin chapa", unconfirmed shared plates) against query (e);
  - QA Moto adds an auto with QA Auto's plate: pending, not chosen; QA Auto's user gets the plate notice (in `net.http_request_queue`);
  - without documents the approval is `vehicle_documents_missing`; with them the admin approves it;
  - QA Moto chooses the auto: his pending offers expire; `find_best_drivers` (its live signature, read at probe time) returns him for an `auto_standard` ride and not for a `moto_standard` one at his position;
  - QA Auto online with a confirmed plate: QA Moto going online with the auto is `vehicle_in_use_elsewhere`; with QA Moto online on the auto before its plate is confirmed, the confirmation is `plate_in_use_elsewhere`;
  - a second `EXECUTE` of the migration changes no row (the md5 of `vehicles`, `driver_documents` and `admin_actions` before and after);
  - QA Moto chooses the moto again and goes online.
- [x] **Step 2: Run it and read the result.** Every line as expected, and afterwards the three md5 of query (b) unchanged (nothing stayed).
  On 2026-12-12, from the SQL Editor (no Supabase MCP in that session, and the CLI's direct Postgres connection does not get through from Luis's network): `PROBE 00745 OK: 0 of 37 checks failed`. The backfill gave what query (e) said (16 removed, 663 approved, 128 "Sin chapa"), plus 529 confirmed plates and 14 approved vehicles whose real plate another account shares (they wait in the panel's queue for a confirmation). A second application changed no row. The pending offers of the vehicle change were not probed (no ride is created in prod; T6 covers them). The migration took **4.6 s** inside the probe, against 27 ms on the scaffold: for that long it holds `vehicles` and keeps `driver_profiles` from changing, so heartbeats and drivers going online wait about 5 s (under the API's 8 s). Apply it at a quiet hour. Afterwards prod had the guard of before (`e73b942b…`), no `review_status` column, no `vehicle_review_notes` and one vehicle with QA Auto's plate: nothing stayed.
  Before building a new probe, check that the drivers in it are still the QA accounts, approved and offline: the probe stops (`PROBE 00745 STOP`) if not.

### Task 9: PR, apply, merge, document

- [ ] **Step 1: Push and open the two PRs** (Eduardo's OK for the push), PR 2 with PR 1's branch as its base, each with the template complete: the prod measurements of Task 0, the rehearsal outputs, the `Cross-review:` line, "Migración: 00745 sin aplicar; se aplica antes del merge".
- [ ] **Step 2: Apply 00745** (Eduardo's OK for this migration) with `apply_migration` named `00745_multi_vehicle_drivers`, so the registry has it by name (CLAUDE.md, `docs/review/schema.md`). Its query is the `DO` of 00671–00686: read the file of the commit to merge with `net.http_get` (a call before), check its md5 against the file's, and `EXECUTE` it only if it matches, which avoids copying 1100 lines by hand. Then verify by object: the three md5 of the self-check, the triggers enabled, the grants, and the entry in `supabase_migrations.schema_migrations`.
  The two calls, in this order (the same for 00713 first, with its own file and md5):
  ```sql
  -- 1. Fetch the file of the commit that will be merged (the request id comes back).
  SELECT net.http_get('https://raw.githubusercontent.com/AgenciaSeniors/TriciGo/<sha>/supabase/migrations/00745_multi_vehicle_drivers.sql');
  -- 2. A few seconds later, as apply_migration named 00745_multi_vehicle_drivers:
  DO $apply$
  DECLARE v_sql text;
  BEGIN
    SELECT content INTO v_sql FROM net._http_response WHERE id = <request id> AND status_code = 200;
    IF v_sql IS NULL OR md5(v_sql) <> '<md5 of the file>' THEN
      RAISE EXCEPTION 'not the file of <sha>: %', coalesce(md5(v_sql), 'no response');
    END IF;
    EXECUTE v_sql;
  END
  $apply$;
  ```
  The md5 is the file's as git has it: `git show <sha>:supabase/migrations/00745_multi_vehicle_drivers.sql | md5sum`. For 00713 at master: `git show origin/master:supabase/migrations/00713_vehicle_on_ride.sql | md5sum`. A refusal of 00745 (55P03 or 40P01) is run again; one of its self-checks names what to decide (for example a pilot online without a moto, query (f)).
- [ ] **Step 3: CLAUDE.md**, on the same branch: a section "Conductores con varios vehículos (00745)" with the rules a future migration must keep (the three bodies and their `-- 00745` blocks, the invariant, `app.vehicles_internal`, the lock order, the plate rule shared with `@tricigo/utils`).
- [ ] **Step 4: Merge** PR 1 and then PR 2 (Eduardo's OK for each PR). PR 2 deploys the panel.
- [ ] **Step 5: Driver OTA** (Eduardo's OK), then the FAQ, the guide and the pinned message.

## Implementation notes

The migration file is the reference; the SQL of Task 2 is the draft the plan review approved. What changed while implementing and reviewing it:

### The number: 00729 became 00740, then 00745

Master took 00729 (`00729_driver_stats_truth`, #1405) on 2026-12-10, before this branch was pushed, and everything moved to 00740. The same day, while the cross-reviews ran, the open PR #1434 took 00740 (`00740_scheduled_rides_search_early`), and the next free number was 00745 (master had 00741; open PRs had 00742 to 00744). The migration was not applied anywhere, so each time everything moved: the files, the comments and messages, and the md5 of the bodies whose text carries the number. Commits and reviews say the number of their day: the plan review 00729, the code reviews of PR 1 and of PR 2 00740.

### Two PRs

The cross-review of the whole branch (60 files, 648,747 characters of diff) ended twice with the reviewer saying the review was incomplete, without a finding: the runner embeds at most 140,000 characters of diff, and one round did not reach the rest. The branch was split into two stacked PRs (see the top of this plan), each with its own cross-review. The commits kept their content; this plan lost its copies of the migration draft and of the rehearsal scripts, which are in the files.

### Driver app and panel (Tasks 5 and 6)

- The vehicle the accept broadcast announces is in its own module, `apps/driver/src/services/workVehicle.ts`, instead of the `invalidateCachedVehicle()` of Task 5, Step 5: the screens run each change through `changeWorkVehicle` (see the code review of PR 2).
- "Agregar vehículo" chooses the ids of the vehicle and of each document and keeps them in every retry, so a retry saves nothing twice, also after an answer that got lost, and uploads only the documents that are missing. "Editar" warns about a review only for a change of type or of the plate it would save, and refuses that change on the chosen vehicle online or during a trip before uploading anything.
- `updateVehicleCargo` turns the guard's codes into their Spanish text, like the other vehicle writes.
- `driverService.getVehicles` reads the reason of each rejected vehicle from `vehicle_review_notes` (see the access findings) and fills `review_reason`; without it the card says "Rechazado".

### Area reviewers (Task 7, Step 3)

`pnpm review:areas` lists access, dispatch, money and schema; not native (no native file changed, and the fingerprint is unchanged). One read-only reviewer per area, on commit `76f81ff1`. Each fix has a rehearsal check that fails without it:

- **Schema.**
  - Applying takes `ACCESS EXCLUSIVE` on `vehicles` and `driver_documents` while dispatch reads them. `SET lock_timeout = '500ms'` (half of `deadlock_timeout`) makes the migration yield instead of blocking the apps (the 00668 pattern; see "Order of release").
  - Section 0 checked the guard's md5 with `NOT IN`, which a missing function (NULL) passes: now `IS NULL OR NOT IN`.
  - An app before 00745 cannot leave "Sin chapa" in its form and retypes the filler; the guard compared the plate text and sent an approved vehicle to review for a change of color. It compares the effective plate now (none without a plate). T8g.
  - A driver put back in review by a direct write could change the type or plate of a vehicle approved before and keep it approved. It goes back to review now, and approving the driver again approves only the vehicle he works with. T17.
  - Deleting a vehicle with SQL sets its documents' `vehicle_id` to NULL, and the document trigger then moved them to another vehicle. It fills the vehicle only on INSERT now. T16.
  - The invariant refused every write of a suspended driver whose chosen vehicle was in a 00650 re-review. It holds for approved drivers now; rejecting a vehicle also un-chooses it, so approving the driver again cannot approve it with him. T19.
- **Dispatch (P2) and money (P3): a Moto Deportiva pilot could work with an auto.** He chose an approved auto and went online; `_moto_deportiva_raw_status` (00679) said "available", but Moto Deportiva goes only to motos and a pilot gets no other offer. `set_current_vehicle` refuses it (`pilot_needs_moto`), approving a pilot's non-moto does not choose it, and the push says why. T18. The money reviewer found nothing else: the migration writes only `vehicles`, `driver_documents`, `ride_offers` (pending to expired) and `admin_actions`, and the approval bonus (00691) is unchanged, checked with a copy of its sequence around the 00745 triggers.
- **Access.**
  - P2: the rejection reason and the reviewer's id were columns of `vehicles`, which a passenger reads for any of his rides (`v_select`, 00713). They are in `vehicle_review_notes` now: only the vehicle's driver reads them, no client writes them, `service_role` has CRUD. `ops_review_vehicle` writes the note and `ops_vehicles` shows it while the vehicle is rejected. The self-check aborts if the table opens to clients or the columns come back (N13, N14). T20.
  - P3: a client inserting a vehicle for another driver got that driver's state from the guard's error (suspended, three vehicles) and took his profile's lock, because row-level security checks an insert after the BEFORE triggers. The guard stops first now: the insert is left to RLS, an update is refused (`vehicle_owner_locked`). T21.
  - P3: approving a driver confirmed his plate even when another account had it, which the backfill does not do. The queue shows it to confirm now. T22.
  - `ops_vehicles` orders the license by `uploaded_at DESC, id DESC`, like the token.

### Accepted limits found while implementing and reviewing

- Choosing a vehicle and accepting an offer at the same instant cannot both succeed for the same driver: choosing requires being offline and accepting requires being online.
- The driver page's "Documentos" section shows the newest document of each type across all his vehicles; each vehicle's own documents are under "Vehículos".
- A passenger of a ride still reads the vehicle's `review_status`, `reviewed_at`, `has_plate` and `plate_key` (00713): states, no text, and he already saw the plate.
- A card goes stale when another account with the same plate removes its vehicle, chooses another or changes its name: the panel reloads it. Names and phones are in the token but not locked: one changed in the instant of the decision is a change made after it.
- Approving a driver locks his profile and then his vehicle, and an edit of that vehicle by him locks them the other way: at the same instant, Postgres cancels one of the two after a second and it has to be repeated.
- A note stays in `vehicle_review_notes` after the vehicle is approved again; it is shown only while the vehicle is rejected.

### The rehearsal now

RED 33 failures (the 20 of the first version, T16 to T27, and T15 for `ops_vehicles_to_review`); GREEN, applied twice; CRLF; `negative.sh` 16; `race.sh` R1 to R11 and R14 with their controls (R12 and R13 went with the rule that no vehicle changes account); `reapply.sh` A1 and A2. After merging master on 2026-12-10, vitest: `@tricigo/api` 2779 of 2780 (`google.test.ts`, TG-105, fails on Windows only: it looks for `
` in files checked out with CRLF) and `@tricigo/utils` 1788.

## Plan review

Work id `multi-vehicle-2-plan` (`cross-plan-tricigo`: Claude Code wrote the plan, Codex reviews it).

- **Round 1 (2026-12-09): BLOQUEADO**, three blockers and one reservation. Each was checked against the plan's SQL and reproduced locally before the fix:
  - **B1.** A second application of the migration removed the vehicles added after the first one: the backfill marked every inactive row as removed. Fixed: the backfill runs on the first application only (`tricigo.m00745_backfill`, set from whether `vehicles.review_status` existed). `reapply.sh` A1 checks that a second application changes no row; A2 shows the check fails without the guard.
  - **B2.** Confirming a plate while both accounts were online left two accounts online with it: the lock and the check ran only when going online. Fixed: `_plate_online_elsewhere` (the per-plate lock and the check) is called when going online, by `ops_review_vehicle` before a confirmation (`plate_in_use_elsewhere`), and by `vehicles_after_write` for any other writer (`vehicle_in_use_elsewhere`). Tests T7f–g; `race.sh` R2 and R3, with the control R4.
  - **B3.** A review bound to status and plate approved a type change the reviewer had not seen. Fixed: the decision is bound to the card's `review_token` (the vehicle row, its documents and the driver's license). Tests T5k–m.
  - **R1.** The apply has to register the migration by its name: Task 9 uses `apply_migration` named `00745_multi_vehicle_drivers`.
  - Same class elsewhere: the driver-approval path approves the vehicle as it is at the click (it was so before 00745; listed under accepted limits); every other path that can make a confirmed plate effective goes through `_plate_online_elsewhere`; no other step of the migration changes rows on a second application (A1).
- **Round 2 (2026-12-09): FIX_NAO_CONFIRMADO.** B1 confirmed. Two points left, fixed in the plan without a third round (as the skill says for a plan), each with a test that fails without the fix:
  - **B2:** the plan had no test of two confirmations of the same plate at the same instant on two online accounts. Added `race.sh` R4 (one confirmation is effective, the other is refused) and its control in R6 (without the plate lock both are effective). The review now takes the plate's lock before reading the card, so the second confirmation reads the first one's commit.
  - **B3:** the token covered the documents' id, type and path and only the license's id, so a verification, a rejection or a license replaced in place by another reviewer left it unchanged, and nothing serialized such a change with the decision. The token now covers every field of the documents and of the license, and the vehicles of other accounts with the same plate; the review locks the documents and licenses `FOR SHARE` and takes the plate's lock before reading the card, and every write of a plate takes that lock too. Tests T5n–p, `race.sh` R5 and its control in R6.
  - All the rehearsal scripts pass again (RED 20 failures; GREEN twice; CRLF; `negative.sh` 12; `race.sh` R1–R6; `reapply.sh` A1–A2).

## Code review

PR 1, work id `multi-vehicle-2-server` (`cross-review-tricigo`: Claude Code wrote it, Codex reviews it).

- **An attempt on 2026-12-10 ended without a verdict**, so it does not count as a round: OpenAI's content filter stopped the reviewer. It was running a case of its own, which was repeated here and is a real race: approving a driver confirmed his plate while another account was registering the same one, because the approval did not take the plate's lock. The state was the one of approving first, but the other account's registration sent no notice. `driver_profiles_approve_vehicle` takes the lock now: the approval waits for the registration and leaves the plate for a reviewer to confirm. `race.sh` R7 and its control in R6.
- **Round 1 (2026-12-10): BLOQUEADO**, one blocker.
  - **B1.** The card showed whether another account with the same plate works with that vehicle and is online, and the token covered neither: after the other account connected, the old card still confirmed the plate. Reproduced here for the chosen vehicle (T23a). The cause was that the token listed its fields apart from the card, so the two could differ. Now one function builds the card (`_vehicle_review_card`) and the token is the md5 of the whole card, plus every column of the vehicle, its documents and the license.
  - Same class: the name of the other account (T23d) and the status of the driver (T23e) were shown and not covered either. Choosing, removing, reviewing and confirming a vehicle did not take its plate's lock, so a change in flight during the decision was not seen: `vehicles_after_write` takes the lock for every change that another account's card shows (`race.sh` R8 and its control). Choosing changes two vehicles, so it takes both plates' locks in one order (R9 and its control); all the locks go through `_vehicle_plate_lock`.
  - Presence left the card instead of entering the token: it changes with every connection and every drop of the app, so a card bound to it would be refused with nothing new to look at, and it decides nothing, because the server checks at the decision that the plate is not online in another account (`plate_in_use_elsewhere`, T7f, R2 to R4). T23f and T23g. The panel of PR 2 loses its online marks.
- **Round 2 (2026-12-10): FIX_CONFIRMADO** on `18504707`, with a case of the reviewer's own: a card loaded before a change it shows is refused. The first run of this round confirmed B1 too, but the runner refused its answer because it listed the API suite as failed (timeouts of 5 s and `google.test.ts` with CRLF, on Windows). It ran again with those files in LF and a 30 s timeout: 2780 of 2780.
- **Second review (2026-12-11), work id `multi-vehicle-2-server-v2`: APROVADO** on `07a35a61`, no findings and no reservations. It was needed because the migration moved from 00740 to 00745 and master was merged after round 2, so the line went stale. The reviewer re-ran the gate commands and the whole rehearsal, plus a case of its own (changing only the formatting of a plate keeps the review and the choice).
- **Then CI's review-map test failed:** `vehicle-review.service.ts` is a new file in a folder every file of which has to be classified (`mustClassify`). It went into access, next to `onboarding.service.ts` (both are the panel's review decisions). Local checks had run that test with its output thrown away. `docs/review/areas.json` is in access, so the line went stale again: third review `multi-vehicle-2-server-v3`.
- **Third review (2026-12-11), work id `multi-vehicle-2-server-v3`, round 1: BLOQUEADO**, one blocker.
  - **B1.** A Moto Deportiva pilot who already works with a vehicle that is not a moto could go online with it. `set_current_vehicle` and the review refused it, but going online did not look, a pilot from before 00745 could arrive with a Confort, and `admin_add_moto_deportiva_pilot` (00679) checked the moto without a lock. Reproduced by the reviewer and here (T24a, R10, R11 fail against `f5d946a2`).
  - Fixed: going online refuses a pilot whose chosen vehicle is not a moto (`_vehicle_online_check`, every writer); a new trigger on `moto_deportiva_pilots` takes the driver's profile lock and refuses a pilot whose chosen vehicle is not a moto (nothing chosen is allowed, as for T18's Hugo); with the pilot online, `vehicles_after_write` refuses a write that leaves another vehicle chosen; the migration refuses to apply while a pilot is online with a vehicle that is not a moto (N15). The vehicle write needs no lock of its own: the vehicle guard already locks the profile for every writer, and the internal writers lock it themselves.
  - Tests: T24a–i (Pía, seeded before the migration with a Confort, cannot go online; Dino cannot become a pilot; Pablo, a pilot online, cannot be left with an auto, and offline he can, but cannot go online with it), N15–N16, and R10–R11 in both orders. Controls: without the pilots' trigger lock R10 makes a pilot who works with an auto; without the guard's profile lock (removed in the database after the migration, since the migration refuses another guard body) R11 leaves a pilot online with an auto. R10 with the pilot first holds even without the trigger's lock: the foreign key's lock of the profile serializes it.
- **Round 2 (2026-12-11): FIX_NAO_CONFIRMADO.** The reviewer moved another account's active Confort into an online pilot's account (an admin's write: take his moto off, then change the Confort's `driver_id`), and it went through: (0) looked only at a new vehicle, one chosen now or a change of type. Fixed after the round, without a review: (0) looks at the row as it ends up, whatever changed (the profile of `NEW.driver_id` is the one the guard locks). T24j and R12 in both orders, with controls (going online first, the moto taken off also waits on its plate lock, so that control removes the plate lock too). Against `52efdb83`, T24j and R12 with going online first fail. The work id closes blocked: a new review needs Eduardo's OK.
- **A new review is run** with Eduardo's OK for this work (work id `multi-vehicle-2-server-v4`), over the whole range again, since the line needs a review from the merge base.
- **Fourth review, first two attempts (2026-12-11): cut by OpenAI's content filter**, without a verdict (an operational failure, not a round). Before the second cut the reviewer was running a case of its own that is a real finding of the same class: an admin moves an active auto whose confirmed plate is online in another account into an online driver's account, and two accounts end online with the plate. (1b) looked only at a confirmation or a vehicle chosen now. Fixed: (1b) looks at the row as it ends up, and the plate lock at the top of `vehicles_after_write` also covers a change of `driver_id` (another account's review card shows whose the vehicle is). T25a–c and R13 in both orders, with the control without the plate lock; against `0bdaf5e2` T25 and R13 fail.
- **Fourth review, third and fourth attempts (2026-12-11): cut by the filter too**, without a verdict. Before the fourth cut the reviewer was checking whether an admin's move of a vehicle into another account obeys the limit of 3. Checked here: it did not (a driver with 3 went to 4), because the guard counted only on an insert, and an admin who undoes a removal (`removed_at` back to NULL) passed it the same way. Fixed: the guard counts for an admin's or a migration's update that moves a vehicle into an account or undoes its removal (a client can do neither), with the destination's profile locked, as for an insert. T26a–f and `race.sh` R14 (two admins moving a vehicle each into an account with 2 at the same instant: one is refused), with its control (without the guard's profile lock, the account ends with 4). Against `0d07a2f2`, T26a–d fail. Retries stopped after the fourth cut.
- **Fifth review (2026-12-12), work id `multi-vehicle-2-server-v5`, with Luis's OK: cut by the filter too**, after the reviewer had found two more cases of an admin moving a vehicle into another account by SQL: the rejection note stayed with the old account, which read the new account's reason (and the new one read nothing), and the moved vehicle was approved with documents the other account had uploaded. No screen moves a vehicle, and the four findings of the last three reviews (a pilot's Confort, an online plate, the limit, these two) all came from that write. **Decided by Luis on 2026-12-12: a vehicle never changes account.** `tg_vehicles_client_guard` refuses a change of `driver_id` or `id` for every writer, first of all, before the internal functions' bypass (`vehicle_owner_locked`); `ops_review_vehicle`'s note follows its vehicle's account (`driver_id = EXCLUDED.driver_id`). T25 is now that rule (an admin, a write without a JWT, inside an internal function, a removed vehicle, the driver; the note stays unread by the other account) and T26 the limit when an admin undoes a removal; T24j expects `vehicle_owner_locked`. `race.sh` R12 and R13 went; R14 is two admins undoing a removal each at once, with its control. Against `3bb7f828`, T24j and T25a–f fail (T26 passes there: the limit on an undone removal came in that commit).
- **Sixth review (2026-12-12), work id `multi-vehicle-2-server-v6`, on `8339fda1`: cut by the filter** after three minutes, while the reviewer was only reading `scaffold.sql` (no case of its own had run).
- **Seventh review (2026-12-12), work id `multi-vehicle-2-server-v7`, on `8339fda1`, with Luis's OK: APROVADO**, no findings and no reservations. The note asked the reviewer not to open `scaffold.sql` (a copy of production's bodies, policies and grants, and test data; its md5 block checks them). The reviewer re-ran lint, types, the API and utils suites (each passed when run alone; run at the same time, three tests per suite went past the 5 s timeout), the migration grants and the whole rehearsal, plus a plate case of its own (`AB-777 777` is a filler, `AB-777 778` is not). It did not look at production: comparing the three bodies and checking that 00745 is still free stay for the preflight (Tasks 0 and 8).
- **After the seventh review (2026-12-12): master merged, and the vehicle queue on the panel's home.** PR 1 conflicted with master in `docs/review/areas.json` (both lists kept); master had also changed `admin.service.ts`, so the v7 line went stale and a new review is due. Since TG-137, CLAUDE.md asks every queue that waits for the team to show on the panel's home and bell (`waitingQueues`), and the vehicle queue did not: a vehicle a driver sends to review could wait unseen. Luis decided to add it here. 00745 gets `ops_vehicles_to_review()`, the length of `ops_vehicles(NULL)` (NULL for anyone but admins and operators), instead of redefining `get_admin_dashboard_metrics` (00737), which would have meant a DROP and CREATE of a function this migration does not own and its prod body in the scaffold. `adminService.getDashboardMetrics` reads both at once; a failed read of the number leaves it unknown and the rest shows. T27 compares the number with the queue (also after a new vehicle is sent to review) and checks marketing, a passenger and no JWT get NULL; T15 checks its grants; the prod probe compares them too (V1b). The production probe has to run again: the migration changed (md5 no longer `6295fc4c…`).

PR 2, work id `multi-vehicle-2-apps`, on top of PR 1.

- **Round 1 (2026-12-10): BLOQUEADO**, three blockers, all about answers that get lost or come late:
  - **R1 and R2.** When the server saved a vehicle or a document and its answer got lost, the retry saved it again. The app chooses the id now: one for the new vehicle and one per photo, the same in every retry. `registerVehicle` and `uploadDocument` look for the row with that id after any error and return it if it is there (the retry can fail on the taken id, on the limit of three that the first attempt filled, or on `document_locked`). If he changed the form between the two attempts, the retry saves the change. Tested with a server that saves and drops the connection.
  - Same class: "Editar" uploaded every photo again in each retry. It uploads only the missing ones, with the same ids.
  - **R3.** Two choices in flight, answered in reverse, announced the wrong vehicle on the next accept. The list runs one action at a time. And since the driver can leave the screen and come back, `workVehicle.ts` keeps nothing while a change has no answer, and reads it from the server after one that failed or overlapped another. The list is read again after a failure too, and a late read does not replace a newer one, there and in the home.
  - The onboarding and "Documentos" upload as before this work (a new name in each attempt): not part of it.
- **Round 2 (2026-12-10): FIX_NAO_CONFIRMADO.** R1 and R2 confirmed. R3 had one case left: the app gives up on a choice that is still running on the server, reads the old vehicle and keeps it, and the choice lands after. Fixed after the round, so no review has seen it yet:
  - The accept announces only the vehicle the server put on the ride (`rides.vehicle_id`, 00713). With another one at hand it goes without the vehicle, which the passenger's card already allows for (his app reads it from the ride), and reads it again.
  - After a change without an answer, no read is kept for a minute: by then the server finished or cancelled it. A refusal of the server is an answer, so it is read at once.
  - The home reads "Trabajas con" again once he is online: the server lets him change vehicle only offline.
  - Tests in `workVehicle.test.ts` and `lateTripResults.screen.test.tsx`; each protection was removed on its own and a test failed.
  - The PR has no `Cross-review:` line until a third round (`--rodada-extra`), which Eduardo decides.
- **Second review (2026-12-11), work id `multi-vehicle-2-apps-v2`, round 1: BLOQUEADO**, one blocker.
  - **R1.** A suspended driver cannot add a vehicle, and Task 5, Step 2 said he could. The plan sentence was wrong: the server refuses it on purpose (`vehicle_add_while_suspended`, T3h, approved with PR 1), the known limits above say so, and the app sends a suspended driver to the suspended-account screen (he reaches "Mis vehículos" only while he finishes a trip). Fixed the sentence, and the list now says why instead of hiding the button in silence: "Tu cuenta está suspendida: para agregar un vehículo, escribe a soporte." A screen test fails without it.
  - CI's review-map test also asked to classify `apps/driver/src/services/workVehicle.ts`: it went into dispatch, next to `openTrip.ts` and `pendingTripStep.ts`.
- **Round 2 (2026-12-11): FIX_NAO_CONFIRMADO.** The reviewer agreed the server and the accepted limits refuse it, and asked for the owner's decision on the requirement before closing R1. Decided on 2026-12-11: a suspended driver cannot add a vehicle (now in the spec, "Agregar vehículo after approval"). A new review is run with Eduardo's OK for this work (work id `multi-vehicle-2-apps-v3`).
- **Third review (2026-12-12), work id `multi-vehicle-2-apps-v3`, round 1: BLOQUEADO**, one blocker.
  - **R1.** An auto approved before 00745 with the old form's example plate (P123456) could not save a new color: "Editar vehículo" checked the plate as a new one (`isPlateAcceptable`), while the server keeps a plate that does not change (`tg_vehicles_client_guard` refuses a filler only on an insert, a new type, a plate added or a new plate). Reproduced by the reviewer with the real function.
  - Fixed: `keepsSavedPlate` (`apps/driver/src/lib/vehiclePlate.ts`) says when the form keeps the saved plate (same type, a plate on both sides, the same plate by its key), and `validateVehicleFields` does not check that plate again. A new plate, a new type or adding one is still checked. Tests: two screen tests in `editVehicle.screen.test.tsx` (the color saves with P123456 and no review; P000000 as a new plate, and Confort with P123456, are refused), the first failing without the fix (1 failed of 7), and `vehiclePlate.test.ts`. Same class: "Agregar vehículo" and the onboarding insert a vehicle, where the server refuses a filler too; no other screen edits a plate.
- **Round 2 (2026-12-12): FIX_CONFIRMADO** on `eeaf1e31`, with a case of the reviewer's own (an emptied plate is refused; `P.123_456` keeps the same key). The reviewer ran the driver suite, its types, lint and `check:i18n`, and limited the round to R1 and what its fix could break; round 1 had said it did not finish reading all 49 files.
- **After the v3 review (2026-12-12): master merged, and the vehicle queue on the panel's home and bell.** master's TG-92 follow-up (#1476) had translated texts in the old `edit-vehicle.tsx`, `cargo-settings.tsx` and `vehicle.tsx`, which this PR had replaced: the conflicts kept this PR's structure (the shared `VehicleFields`, the redirect of `vehicle.tsx`) and the vehicle form took master's rules (each default is the Spanish of its key, the capacity error passes `{{max}}`, "Error" and "OK" translated), as `i18nKeys.test.ts` and `untranslatedText.test.ts` asked (`f46b6d06`). In `driver.json`, this PR's plate text and master's capacity text are both kept. Then the queue (`waitingQueues`): an entry for `/vehicle-review` with `vehicles_to_review` (from `ops_vehicles_to_review`, PR 1), its texts in es, en and pt, and `panelHome.screen.test.tsx`: the home and the bell show and add it up (the operator too), "Sin novedades" needs it read, marketing does not get it; four of those cases fail without the entry. A new review is due: files of review areas changed on both sides.
- **Fourth review (2026-12-12), work id `multi-vehicle-2-apps-v4`, round 1: BLOQUEADO**, two blockers, both in the driver app, both checked in the code before the fix:
  - **R1-01.** A photo the driver changed while the one before was uploading was marked as uploaded without being uploaded: the save went over a copy of the photos taken when it started and marked each slot by its index when an upload finished. The screen said "sent" and the review got the old photo. Fixed in `usePhotoSlots`: every write goes through one `setPhotos` that keeps the photos as they are now, and `uploadMissing` uploads what is missing reading them, one at a time; a finished upload marks its slot only if the slot still holds that photo (its `documentId`). A photo picked during the upload, or whose compression ends after "Guardar", is uploaded in the same save. Both screens use it.
  - **R1-02.** A suspended driver with a trip in progress who changed the plate of his chosen vehicle uploaded the photos before the app checked anything, and then the server refused the change: the review check looked only at approved drivers. The server refuses a new type or plate to a suspended driver with or without a trip (`vehicle_change_while_suspended`), so the screen now says so (`vehicles.change_suspended`) before any upload.
  - Tests: `addVehicle.screen.test.tsx` and `editVehicle.screen.test.tsx` hold the first upload, change the photo and release it (the new photo is uploaded before "sent" or before the save); two cases of a suspended driver changing the plate, on a trip and offline. The four fail against the code before the fix. The other upload screens (`profile/documents.tsx`, `onboarding/documents.tsx`, the selfie) upload each photo as it is picked and read again; this PR does not change them.
- **Round 2 (2026-12-12): FIX_NAO_CONFIRMADO.** R1-02 confirmed. R1-01 had one case left: a photo chosen just before "Guardar" enters its slot only after its compression; when the other uploads finished first, `uploadMissing` returned without it and the screen said "sent" (the reviewer ran the hook with the compression held). Fixed after the round: `usePhotoSlots` counts the photos being chosen, from the permission prompt and the picker until the compressed photo is in its slot, and `uploadMissing` waits for them before it ends, so a photo chosen before the save ends goes in it. Tests in both screens hold the compression of the new photo, send, and check there is no "sent" and no save until it is uploaded; both fail against `3518a800`. The work id closed blocked: a new review (`multi-vehicle-2-apps-v5`) follows.
- **Fifth review (2026-12-12), work id `multi-vehicle-2-apps-v5`, round 1: BLOQUEADO**, two blockers, both in the recovery of a photo after Android killed the app with the picker open (TG-53), both checked in the code:
  - **R1-01.** The save did not wait for the read of a recovered photo: `consumeRecoveredPickerAsset` ran outside the photos being chosen, so a save that already had its photos could end before the recovered one was in its slot. The read is now tracked from its start until the photo is in its slot, so the save waits for it.
  - **R1-02.** A recovered photo could go to another vehicle: the marker kept only the slot's index, and every "Editar vehículo" shares the flow `edit-vehicle-photo` (with one vehicle per driver it could not happen). The marker now also keeps the vehicle (`target`), `consumeRecoveredPickerAsset` takes an optional match and keeps an asset that does not match for the screen it belongs to, and "Editar vehículo" recovers only once it knows which vehicle it opened (before that, nothing is recovered and a photo picked meanwhile is not marked). The passenger app's copy of `cameraRecovery.ts` takes the same change (a test keeps the two equal); it does not use the match, so it behaves as before.
  - Tests: `cameraRecovery.test.ts` (the real module: a photo of vehicle A is not given to B's screen, then is to A's); in both screens a held recovery read with a save started (no "sent", no save, until the recovered photo is uploaded); in "Editar vehículo", another vehicle's recovered photo stays out of the form, its own launches carry its vehicle, and the photo goes back to its own vehicle's form. The four new failing cases fail against `0bcbee30`.
- **Fifth review, first try of round 2** (an operational failure: the reviewer listed R1-01 as a reservation, so the runner refused the answer and it does not count as a round). It confirmed R1-01 and found that R1-02 still lost a photo: a screen that went away while the read was pending took the recovered photo and dropped it, so the next screen of its vehicle found nothing. Now the match also says no for a screen that went away, and a screen that took the photo and then went away gives it back (`restoreRecoveredPickerAsset`, in both copies of `cameraRecovery.ts`). Tests: `cameraRecovery.test.ts` (a photo given back goes to the next screen of its vehicle, once, and does not replace another one waiting) and, in "Editar vehículo", the read held while the moto's screen goes away, the auto's opens and goes away, and the moto's opens again: the moto's form gets the photo. Both fail against `33ad6bdc`. The other recovery flows (onboarding documents, document re-upload, avatar, selfie, and the passenger app's two) drop a photo the same way when their screen goes away during the read; this PR does not change them (one screen per flow, and the read runs once, when the app starts).
