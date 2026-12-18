# TG-160 | Part 1 server evidence

Branch `codex/TG-160-part1` starts at `d0568e64` on [plan PR #1542](https://github.com/AgenciaSeniors/TriciGo/pull/1542).
Scope covers [steps 1 through 4 and the server switch](2026-12-18-TG-160-destination-confirmation.md#part-1-in-detail--server-rules-and-proof).
No mobile, web or shared client changes. No deployment, live reads or remote migration.

## Local commands and results

Run from the repository root. Only use the two database commands with the disposable
PostgreSQL and PostGIS cluster described in [the rehearsal guide](../../../supabase/tests/README.md).
The runner drops and recreates `rehearsal_00783`.

1. **Setup.** `corepack enable && pnpm install --frozen-lockfile` stopped at the read-only
   system shim directory. Retried with `corepack enable --install-directory /workspace/work/bin`,
   that directory first on PATH, writable Corepack and pnpm caches, and the environment proxy.
   `pnpm install --frozen-lockfile` succeeded with pnpm 9.15.4 in 13.9 s for 13 projects.
2. **RED first.** Wrote the rehearsal before the migration (test commit `cdcc757d`).
   `supabase/tests/00783/run.sh none` exited **2** locally. The client
   `/usr/lib/postgresql/16/bin/psql` was missing. No SQL ran. Expected on a test cluster
   is exit **1** with these assertions, in any order.

   ```text
   FAIL B1 stable destination request
   FAIL B1 stable pickup request
   FAIL R2 default disabled
   FAIL R3 request-specific replies
   FAIL manual arrival RPC missing
   ```

3. **GREEN after implementation.**
   `supabase/tests/00783/run.sh supabase/migrations/00783_destination_confirmation.sql`
   also exited **2** locally before database creation. Expected on the Mac is **0** and
   `PASS` after applying the migration twice as the non-superuser owner. Neither local
   attempt is a passing rehearsal.
4. **Static checks.** Both `bash -n supabase/tests/00783/run.sh` and
   `bash -n supabase/tests/00783/concurrency.sh` exited 0. `git diff --check origin/master...HEAD`
   passed. `node scripts/check-migration-grants.mjs` passed for 52 relations in 166 files.
   `pnpm check-types` passed all 10 tasks, with all 10 cached on repeat.
   `pnpm review:areas` identified `schema`.
   `node --test scripts/ci/rehearsal-plan.test.mjs scripts/ci/rehearse-changed-migrations.test.mjs`
   passed 182 of 182 planner and runner tests.

## PostgreSQL rehearsal in GitHub Actions

[Migration rehearsal on ed8dff67](https://github.com/AgenciaSeniors/TriciGo/actions/runs/50230725398/job/154919843867)
ran both commands above with PostgreSQL 17.5, PostGIS and `en_US.utf8`. The CI runner
requires RED exit 1 with a FAIL line and GREEN exit 0. It reported the following in order.

```text
bash supabase/tests/00783/run.sh none
FAIL B1 stable destination request
FAIL B1 stable pickup request
FAIL manual arrival RPC missing
FAIL R2 default disabled
FAIL R3 request-specific replies

bash supabase/tests/00783/run.sh supabase/migrations/00783_destination_confirmation.sql
PASS
1 rehearsal(s) run, 0 problem(s).
```

The four existing-column notices on the second application were expected. Subsequent
test additions separate the next 260 m tap from the 500 m bound, exercise a 299 s yes,
check proximity after a refusal and cover the in-band manual boundary values. Use the
[latest PR checks](https://github.com/AgenciaSeniors/TriciGo/pull/1553/checks) for the expanded run.

## What the rehearsal checks

The scaffold uses the repository's driver RPC, client write guard, version trigger and wrapper,
real geographic distance calculations, synthetic assignments and a push counter. It compares
ride snapshots, payment and finish fields, synthetic ledger counts and wallet balance. It
does not exercise actual payment, push or cancellation services. The cancellation contender
performs a conditional status update under PostgreSQL row locking.

* Verify a disabled, missing or malformed switch keeps the ride and audit unchanged,
  including a disable after a positive eligibility read.
* Keep the first ID, timestamp, version and single push through retries. At pickup,
  retry at 10 and 20 seconds and accept the original question. Test 100, 100.1, 260,
  500, 500.1 and 2,000 m, server time at 59.999 and 60 s, and expiry at 300 s.
* Reject stale assignments, ride-only destination answers, ambiguous legacy pickups,
  cross-account replays, raw writes, cargo, missing GPS and pending stops. Persist
  refusal, require both IDs for reversal and protect both manual paths.
* Check one audit and the same arrival timestamp on success, no completion or charge,
  rollback on audit failure and no duplicate event on replay. Two sessions exercise
  both lock orders for manual arrival against yes, no and cancellation, plus two manual
  attempts. The holder observes a blocked waiter via `pg_blocking_pids`.

## Function chain and review

The last full `update_ride_status_v2` is in 00537. The reference in
`supabase/tests/00753/live-bodies.sql` includes the 00634 null-safe owner gate,
00659 receipt time and 00692 driver-specific trail. Compared the copied scaffold body
byte for byte to that snapshot and applied the six substitutions offline. Each anchor
matched once. The migration copies the installed definition with `pg_get_functiondef`
only after checking `prosrc` and verifies the resulting body again. Unexpected bodies abort.

| Body | MD5 of prosrc |
| --- | --- |
| After 00692 | `e856be9516009c86bb038c0cbb90f4c9` |
| After 00783 | `e759a9e5ef21a70921bafeae4c0ebcb6` |

The diff adds local variables, rejects missing identities and stale arrival steps, binds B.2 to
the active leg and distance, deduplicates B.3 and checks refusal in B.4. It retains terminal
transition guards, ordinary transitions, GPS consent, proximity, pickup billing timestamps,
the existing far event and the trail fallback. The versioned wrapper is unchanged.

<details>
<summary>Driver RPC body diff against the 00692 snapshot</summary>

```diff
--- update_ride_status_v2 (00692)
+++ update_ride_status_v2 (00783)
@@ -13,2 +13,4 @@
   v_bypass_max_m  INTEGER := 500;
+  v_at timestamptz;
+  v_gate jsonb;
 BEGIN
@@ -30,4 +32,11 @@
   SELECT user_id INTO v_driver_user_id FROM driver_profiles WHERE id = v_ride.driver_id;
-  IF NOT is_admin() AND auth.uid() IS DISTINCT FROM v_driver_user_id THEN
+  IF auth.uid() IS NULL OR v_driver_user_id IS NULL
+     OR (is_admin() IS NOT TRUE AND auth.uid() IS DISTINCT FROM v_driver_user_id) THEN
     RAISE EXCEPTION 'Forbidden';
+  END IF;
+
+  IF (p_new_status = 'arrived_at_pickup' AND v_ride.status <> 'driver_en_route'
+        AND NOT (v_ride.status = 'accepted' AND is_admin() IS TRUE))
+     OR (p_new_status = 'arrived_at_destination' AND v_ride.status <> 'in_progress') THEN
+    RAISE EXCEPTION USING MESSAGE='ride_changed', DETAIL='ride_changed';
   END IF;
@@ -92,4 +101,8 @@
     -- Path B.2: rider already confirmed bypass (GPS jitter case)
-    IF v_ride.gps_override_confirmed_at IS NOT NULL
-       AND v_ride.gps_override_confirmed_at > now() - INTERVAL '5 minutes' THEN
+    v_at := clock_timestamp();
+    IF v_distance_m <= v_bypass_max_m
+       AND v_ride.gps_override_request_id IS NOT NULL
+       AND v_ride.gps_override_target = v_target_label
+       AND v_ride.gps_override_confirmed_at >= v_ride.gps_override_requested_at
+       AND v_ride.gps_override_confirmed_at > v_at - INTERVAL '5 minutes' THEN
       UPDATE rides SET status = p_new_status::ride_status, gps_check_distance_m = v_distance_m::integer, updated_at = now() WHERE id = p_ride_id;
@@ -103,4 +116,23 @@
     IF v_distance_m <= v_bypass_max_m THEN
-      UPDATE rides SET gps_override_requested_at = now(), gps_check_distance_m = v_distance_m::integer WHERE id = p_ride_id;
-      RETURN jsonb_build_object('success', false, 'gated', true, 'reason', 'pending_rider_confirmation', 'distance_m', v_distance_m::integer, 'target', v_target_label, 'threshold_m', v_threshold_m);
+      -- A pending request (including a refusal) never ages out. Only
+      -- a consumed, expired yes or a different leg needs a fresh identity.
+      IF v_ride.gps_override_request_id IS NULL OR v_ride.gps_override_requested_at IS NULL
+         OR v_ride.gps_override_target IS DISTINCT FROM v_target_label
+         OR v_ride.gps_override_confirmed_at IS NOT NULL THEN
+        UPDATE rides SET gps_override_request_id = gen_random_uuid(),
+          gps_override_target = v_target_label, gps_override_requested_at = v_at,
+          gps_override_confirmed_at = NULL, gps_override_rejection_id = NULL,
+          gps_override_rejected_at = NULL, gps_check_distance_m = v_distance_m::integer
+          WHERE id = p_ride_id RETURNING * INTO v_ride;
+      END IF;
+      v_gate := jsonb_build_object('success',false,'gated',true,'reason','pending_rider_confirmation',
+        'target',v_target_label,'threshold_m',v_threshold_m,'distance_m',v_distance_m::integer,
+        'request_id',v_ride.gps_override_request_id,'requested_at',v_ride.gps_override_requested_at,
+        'answer',CASE WHEN v_ride.gps_override_rejection_id IS NULL THEN 'pending' ELSE 'rejected' END,
+        'rejection_id',v_ride.gps_override_rejection_id);
+      IF v_target_label = 'destination' THEN
+        v_gate := v_gate || jsonb_build_object('deadline',v_ride.gps_override_requested_at + interval '60 seconds',
+          'remaining_s',public._arrival_remaining_seconds(v_ride.gps_override_requested_at,v_at));
+      END IF;
+      RETURN v_gate;
     END IF;
@@ -114,2 +146,6 @@
     IF p_new_status = 'arrived_at_destination' AND p_confirm_far THEN
+      IF v_ride.gps_override_target='destination' AND v_ride.gps_override_rejection_id IS NOT NULL
+         AND v_ride.gps_override_confirmed_at IS NULL THEN
+        RAISE EXCEPTION USING MESSAGE='rider_rejected', DETAIL='rider_rejected';
+      END IF;
       UPDATE rides SET
```

</details>

The legacy `rider_confirm_driver_arrival` body is absent from the repository. No replacement
was invented. The trigger checks its write to the ride, tested with simulated legacy writes.
Before deployment, separately verify the installed legacy body, permissions, trigger order
and installed driver hash. The schema review identified and corrected a missing test grant,
legacy pickup ambiguity after redispatch, arrival timestamp and cross-account replay coverage.
`node scripts/cross-review-tricigo.mjs runner` exited 2 because the personal runner was
unavailable. Code cross-review remains required. Round 2 FIX_CONFIRMADO applies to the plan.

## Activation remains pending

Eduardo has yet to confirm B1, R3, R4 and R2. The seed is JSON `false` and preserves an existing
operator choice. Only JSON `true` enables the new manual route. Applying 00783 would also
change request deduplication, consent limits and legacy answer handling independently of the
switch. Coordinate the rider rollout before applying it. No client is changed here.

Keep the switch off pending verified yes/no support on both rider platforms and web.
Record the tested releases, window and counts. Require 100% of a nonempty set of reporting
installations active in the previous 14 days, zero unknown versions and zero unresolved
active booking customers. Reassess returning old installations. Never enable on deploy.
