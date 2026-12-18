# TG-112: past driver profile without contact data

## Goal and acceptance

A rider who has any ride whose driver_id points to a driver profile can always read that driver's abbreviated name, maintained completed-trip count and current active vehicle make, model and color. Return the same empty set for an unrelated caller and a nonexistent driver. No plate, phone, location, documents or inferred verification. Keep 00180 and 00734 unchanged. The app must tolerate 00759 not being applied.

## Implementation

- Add 00759_get_past_driver_profile.sql: a stable SECURITY DEFINER SQL function with search_path public, pg_catalog; null-safe history membership gate; no role bypass; explicit ACLs and postconditions on ACLs, shape and configuration.
- Take p_driver_id as driver_profiles.id. Reuse _third_party_person_name from 00734. Read total_rides_completed, never legacy total_rides. Select the newest active vehicle by created_at descending, id ascending, matching the existing vehicle-selection tie breaker without a ride service preference.
- Omit verification: the schema has document-level is_verified, not driver-level verification. Do not infer it from approval or any single document.
- Add supabase/tests/00759/ using the unchanged template runner. Reuse the verified 00734 scaffold and baseline RPC to check that both existing contracts remain unchanged. Assert history access across statuses, stranger/nonexistent/null callers, anon permissions, exact output, maintained counts, multiple vehicles and no active vehicle.
- Add a small API service and exported DTO with runtime response validation and an explicit projection. Return null on an absent RPC, any other read error or malformed data.
- In DriverProfileScreen, supplement an old ride or an unavailable 24-hour read with this optional profile. Scope asynchronous results to the same driver and ride. Preserve existing fallback data and reviews on failure. Never render a plate in this profile; contact rules remain tied to the active ride.

## Risks

The new read deliberately widens only the history-authorized fields, with no time window. Multiple active vehicles have no single global in-service marker: choose the newest active one deterministically. Historical links carry rideId; legacy user-only links still search the latest 20 rides. No production access or migration apply is authorized.

## Verification commands for the reviewer

Existing checks available before implementation:

- node scripts/check-migration-grants.mjs
- node node_modules/typescript/bin/tsc --noEmit -p packages/api
- node node_modules/typescript/bin/tsc --noEmit -p apps/client
- Read supabase/migrations/00180_driver_profiles_pii_lockdown.sql and supabase/migrations/00734_finished_ride_driver_for_rider.sql.
- From apps/client: node ../../node_modules/vitest/vitest.mjs run --project screens src/screens/__tests__/afterRide.screen.test.tsx src/screens/__tests__/rideDetailOldRide.screen.test.tsx

After implementation, run the API service tests, the two screen cases and the 00759 rehearsal in RED (none) and GREEN (migration applied twice). Vitest and PostgreSQL are delegated to the orchestra because of the sandbox restrictions.

## Plan review

Areas: access, schema. The opposite-model review is pending with the coordinating orchestra. Its runner requires external execution and worktree operations forbidden in this task. No approval is claimed. The user explicitly authorized completing the implementation in this worktree under those constraints.
