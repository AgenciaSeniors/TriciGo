# TG-10 · Keep bookings working when guest contact reads change

**Status (2026-12-23).** Both booking RPCs are fixed in migration
[00805](../../../supabase/migrations/00805_booking_rpcs_read_only_readable_columns.sql),
written and rehearsed, not applied. What is left is under [Pending](#pending).

## What was built

- Both RPCs insert the ride returning only its ID and read the answer once,
  after the last write. The guest's name and phone always come back null.
  Signatures, validation, errors, invoker execution, grants, search path and
  the order of the writes did not change.
- A ride that cannot be read back raises `ride_not_readable` and nothing is
  created. Before, the RPC answered the ride as it was inserted, without the
  stops' surcharge or the dispatch round.
- The migration stops without changes when a function is missing, duplicated
  or has a body it does not know. It can run twice.

**Difference from the draft.** Step 2 asks for a reviewed explicit list of
readable columns. The list is built from `pg_attribute` on every call instead,
with a null for each column the caller has no `SELECT` on. With a list written
by hand, a column added to `rides` later comes back null without any error, and
the next column made private breaks every booking again. Both RPCs run as the
caller, so the read cannot return more than the caller may read. Measured
locally with 102 columns, it adds about 0.07 ms per booking.

## Pending

1. Review 00805 and apply it. It needs 00733 and 00773 in place, and no app
   change: `createRide` already drops both contact fields from the answer.
2. Run both RPCs through an isolated PostgREST with a build older than the
   projection change (step 3 of the sequence). The rehearsal calls them as
   `authenticated` under RLS, not over HTTP.
3. Confirm the compatible builds, the contact RPCs, the Realtime publication
   and the pickup-location policy (step 4). Only then, a migration that revokes
   `SELECT` on `rides` from `authenticated` and grants it on every other column.
4. Switch guest rides on: drop `rides_guest_booking_rollout` and set
   `guest_rides_enabled`.

## Run the rehearsal

On a disposable Postgres ([how](../../../supabase/tests/README.md)), with or
without PostGIS. Run so far on Postgres 16. CI uses 17 with PostGIS.

```sh
bash supabase/tests/00805/run.sh none # must fail: permission denied for table rides
bash supabase/tests/00805/run.sh supabase/migrations/00805_booking_rpcs_read_only_readable_columns.sql
```

## Decision to review

Keep guest creation disabled. First make ordinary deliveries and passenger
rides with stops work when authenticated clients can read the usual ride
columns but cannot read either guest contact column. The
[original plan](2026-12-12-tg10-ride-for-someone-else.md#delivery-and-risks)
calls out deliveries. The subsequent stops RPC needs the same treatment.
This is a forward compatibility failure on a **simulated future schema**.
There is no evidence here that either booking fails under current grants.

## Evidence on 757db753

The API uses [explicit projections](../../../packages/api/src/services/_ride-projection.ts)
for ordinary inserts. Its [atomic paths](../../../packages/api/src/services/ride.service.ts)
use RPCs. Both run with caller permissions. Both use a wildcard twice.

| Existing RPC | Insert returning the entire ride | Fresh read after child writes | A1 with fixture grants | A1 with contact columns added | A1 excluding contacts from reads |
| --- | --- | --- | --- | --- | --- |
| [Delivery](../../../supabase/migrations/00733_create_ride_with_delivery.sql) | line 115 | line 187 | Pass | Pass | Fails |
| [Stops](../../../supabase/migrations/00773_create_ride_with_stops.sql) | line 104 | line 134 | Pass | Pass | Fails |

The six runs used the stock A1 inputs and the same migration twice on a
fresh fixture each time. C1 (ordinary insert), F1 (function shape) and F2
(execute permissions) passed on all six. Both restricted A1 calls reported
`permission denied for table rides`. The fixtures do not include the full
production schema. The experiment changes only the three columns and
read permissions described above.

## Implementation sequence after independent plan review

1. Start with the next free migration and a new test directory under
   `supabase/tests/`. Check the current deployed bodies and signatures
   before implementing. Stop on unexpected drift. Leave historical
   migrations and the booking gate in [00769](../../../supabase/migrations/00769_guest_ride_slots.sql)
   unchanged. Reproduce both failures before modifying either RPC.
2. Preserve both signatures, invoker execution, validated input fields,
   ownership checks, grants, pinned search paths and transaction boundaries.
   The intermediate row is used only for its ID. Capture just that ID for
   child inserts. After all children are written, populate the existing
   return type from a reviewed explicit list of readable columns. Leave the
   two contact fields null. Fail the transaction on a missing final row.
   Preserve the current dispatch round, status, stop-adjusted fare and
   requester flag. Keep the same client booking ID for lost-answer recovery.
3. Exercise the new migration twice over the existing schema, then with
   contact reads restricted in the local fixture. Test the same account
   and the same request through an isolated PostgREST stack, including a
   client predating the projection change. Keep existing RLS and each
   caller's permissions. A failed insert or child write leaves no booking.
   A failed read after commit recovers the original booking. Do not retry
   a permission error through the non-atomic fallback. Verify the two RPC
   call sites and the no-stop insert in `ride.service.ts`.
4. Treat deployment, column grants and feature activation as separate
   decisions. Before changing grants, verify compatible builds, contact
   RPCs and projections in rider, driver, web and admin. Verify the Realtime
   publication excludes guest contacts and that the pickup-location policy
   from [00433](../../../supabase/migrations/00433_rider_location_private_channel.sql)
   honors who rides along. Test ordinary passenger and cargo pickup
   sharing as positive controls. Stop rollout if any old client regresses.
   Stopping new guest creation must leave existing trips available.

## Acceptance

- Delivery with and without stops still attaches its package once, returns
  the updated dispatch round and never leaks contact fields. Passenger
  booking with one and three stops returns the recalculated fare. Reject a
  fourth stop, a bad child row and a mismatched requester atomically.
- Both RPCs stay usable during staged client rollout. No broadening of read
  grants or function authority. Unknown body, trigger or column drift stops
  the migration. Verify the negative and CRLF cases of both existing suites.
- Reconnect after a lost reply. Check both active rides by ID, including a
  late contact response after a switch. In an isolated environment verify
  both call targets, one guest SMS at most, correct tracking after a cold
  start, no false requester contact alerts and the ordinary SOS controls.
  Record the actual builds and outcomes separately from local tests.

## Verification commands for the reviewer

Run from the repository root with dependencies installed. The second block
uses a fresh local Postgres 17 cluster with PostGIS, Unix sockets only,
and disposable copies of the fixture runners. Set PGBIN to the directory
containing initdb, pg_ctl and psql. Run as a non-root user. The expected
failures describe the current baseline, not the future acceptance tests.

```sh
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 createRideLostAnswer.test.ts)
rg -n 'RETURNING [*]|SELECT [*] INTO v_fresh' supabase/migrations/007{33,73}_*.sql
```

```bash
set -euo pipefail
: "${PGBIN:?Set PGBIN to a local PostgreSQL bin directory}"
export PGHOST="$(mktemp -d)" PGUSER=pgtest PGPORT=5432 LC_ALL=C
base="$PGHOST"
"$PGBIN/initdb" -D "$base/db" -U pgtest --no-locale -E UTF8 >/dev/null
"$PGBIN/pg_ctl" -D "$base/db" -l "$base/server.log" -o "-h '' -k $base -c jit=off" -w start
trap '"$PGBIN/pg_ctl" -D "$base/db" -m fast -w stop' EXIT
test "$("$PGBIN/psql" -XqAt -d postgres -c 'show data_directory')" = "$base/db"
for n in 00733 00773; do
  src="supabase/tests/$n"
  sed '/^val "A2 /,$d' "$src/run.sh" > "$base/run.sh"
  for mode in original columns restricted; do
    cp "$src/scaffold.sql" "$base/scaffold.sql"
    if [ "$mode" != original ]; then
      cat >> "$base/scaffold.sql" <<'SQL'

ALTER TABLE public.rides ADD COLUMN requester_rides_along boolean NOT NULL DEFAULT true,
  ADD COLUMN passenger_name text, ADD COLUMN passenger_phone text;
SQL
    fi
    if [ "$mode" = restricted ]; then
      cat >> "$base/scaffold.sql" <<'SQL'
REVOKE SELECT ON public.rides FROM authenticated;
SELECT format('GRANT SELECT (%s) ON public.rides TO authenticated',
              string_agg(quote_ident(attname), ', ' ORDER BY attnum))
FROM pg_attribute WHERE attrelid = 'public.rides'::regclass
  AND attnum > 0 AND NOT attisdropped
  AND attname NOT IN ('passenger_name', 'passenger_phone')
\gexec
SQL
    fi
    out="$base/$n-$mode.log"
    bash "$base/run.sh" supabase/migrations/"$n"_*.sql >"$out" 2>&1
    for check in C1 F1 F2; do grep -q "^PASS  $check " "$out"; done
    if [ "$mode" = restricted ]; then
      grep -q '^FAIL  A1 .*permission denied for table rides' "$out"
    else
      grep -q '^PASS  A1 ' "$out"
    fi
    printf '%s %s matched the baseline\n' "$n" "$mode"
  done
done
```

## Plan review

Pending independent review of 00805 for access, schema, dispatch and money.
00805 changes the two RPCs and nothing else: no read permission, feature
state, deploy configuration or client. The launch and device checks remain
open.
