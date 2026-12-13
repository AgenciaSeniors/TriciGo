# TG-65 rehearsal

Run from the repository root against a disposable local PostgreSQL instance with PostGIS:

```sh
bash supabase/tests/00753/run.sh none
bash supabase/tests/00753/run.sh supabase/migrations/00753_redispatch_on_driver_cancel.sql
```

The first command must exit 1 with `FAIL` assertions. The second must finish with `PASS` and
prints actual functional assertion counts. Connection variables are `PGHOST`, `PGPORT`,
`PGUSER` and `PGBIN`, as in the repository template. The runner creates and removes only
`rehearsal_00753`, `rehearsal_00753_crlf` and `rehearsal_00753_guard`.

The scaffold includes the existing 00726 scaffold and applies the actual 00726 migration
before installing the other dependency bodies. `none` therefore means TG-64 without TG-65.
The seven approved starting hashes and three additional support hashes are recomputed from
the repository chain. `live-bodies.sql` checks them in `rehearsal.body_inventory`; the same
inventory pins all final bodies, including the passenger overload and notice trigger.
Unknown bodies and the pre-00726 cancel body must abort without partial schema/function edits.

Scheduled rides share `activate_scheduled_rides`' ten-minute dispatch window. Functional
assertions cover activation at five minutes, direct dispatch deferral at two hours, driver
cancellation at five minutes with new offers, and an accepted two-hour fixture whose
cancellation returns it to searching without offers and resets `scheduled_notified` to false.
The column guard remains unchanged: it already permits that server-side notification reset.

The state transition and column guards, vehicle/finish reset, dispatch, matching with TG-64
pauses, reclaim, offer counters, offer/reoffer pushes and ride push/SMS bodies are real
repository dependencies. The unmodified generic driver status RPC is included too: the new FSM edges cannot
be reached through it without the cancellation context. Only HTTP delivery is captured in `rehearsal.push`; transport headers
are never recorded. Support ownership and unrelated affordability boundaries have small
fixture implementations. The estimate snapshot is synthetic JSON: the cancellation compares
its entire value and all unrelated ride fields before/after. A fixture can set a completed
state to test panel metrics without running a payment or settlement function.

`concurrency.sh` uses independent psql connections. The holder confirms via `pg_stat_activity`
that the contender is blocked on the ride before committing. It exercises passenger-first,
driver-first and duplicate-driver cancellation with direct and wrapper RPCs, stale acceptance,
B accepting against a versioned passenger cancel in both orders, and reclaim/cancel in both
orders, including a reclaim that selected its release before cancellation. Sequential calls are not counted
as race evidence.

Legacy passenger callers intentionally retain their old race semantics. The strict one-success
guarantee requires both 00753 and a caller that sends the displayed three-field expectation.
The panel's accepted denominator still reflects current assignments; this change does not
reconstruct historical assignment events.

Execution status: both runner commands were attempted in the restricted implementation session,
but stopped before creating a database because `/usr/lib/postgresql/16/bin/psql` was missing.
SQL assertions, repeat application, CRLF and concurrency checks remain for the orchestration
session. Final dispatch/cancel hashes were recomputed offline from the exact dependency bodies
and patch anchors, including a check that the same calculation reproduces the previous hashes.
No database, migration application or deployment was run here.
