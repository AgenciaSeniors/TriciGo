# TG-339 | Run the scheduled ride watcher under its synthetic rider

The four cases call the plural watcher for rider-1. The watcher discards
results for a different or absent session after the list read. The spec
prepares the ride store only. Three failures and a passing retention case
do not show that the detail read was attempted.

1. Reproduce on 6f4e9bf2. Check the lookup arguments on the network-failure
   path so that an early return cannot pass as a failed detail read.
2. Set up the same synthetic rider in the actual auth store, then restore
   its initial state on teardown after stopping the watcher. Keep the
   session guard, polling, fake time and all ride assertions intact.
3. Run this suite, the neighboring watcher specs including session changes,
   the scheduling screens, type checking and lint. This is a test fixture
   change only. No live users, services or device sessions are involved.
