# TG-36 · Better offers and waiting at intermediate stops

[Product discussion](https://edua56621636.atlassian.net/browse/TG-36).
Scope: a receipt correction and a proposal. Keep feature flags and all fare
rules unchanged. No new waiting fee is approved or enabled.

## One amount, two groups of drivers

When the rider raises a searching trip's fare, eligible drivers who saw the
old offer and newly eligible drivers in the wider radius should see the new
amount. An expanded radius can also happen without a price change.

- [00708](../../../supabase/migrations/00708_rider_offer_raise.sql) checks
  the expected fare, search state and timing under a ride lock. It expires
  pending, expired and rejected offers past the cooldown and dispatches again.
  An old offer is only renewed if its driver is still eligible. Normal
  blocking, location, service and driver exclusions continue to apply.
- The [dispatch fixture](../../../supabase/tests/00739/after-00753.sql)
  selects a radius by elapsed search time. [00739](../../../supabase/migrations/00739_scheduled_rides_search_at_their_time.sql)
  uses the search start for scheduled rides. The price and search expansion
  have separate controls. A rider action is required for the current raise.
- A successful raise can return zero pending offers. Even a positive number
  measures offers rather than phone delivery. Both rider and web confirmation
  must report only the new fare. No promise of a push, acceptance or ETA.

### Rehearsal

On master `757db753` the [00708 fixture](../../../supabase/tests/00708/tests.sql)
tests re-offers, receipt and pricing, while the [00739 fixture](../../../supabase/tests/00739/tests.sql)
checks both radius stages. The author also combined the 00708 raise with
the 00739 dispatch body on isolated PostgreSQL, using fixed candidates and
an in-memory notification sink. These are synthetic cases.

| Condition | Expected outcome |
| --- | --- |
| Two drivers at 0.5 and 2 km, a third at 12 km, search age 44 seconds | Only the two within 8 km see offers. Disabled or premature increases leave the amount unchanged. |
| First rejects, second is pending, rider confirms +10% at 45 seconds | 2,900 becomes 3,190 CUP. The 50 km search renews both nearby offers and creates one distant offer. Three notification payloads. |
| Both prior drivers excluded, next candidate at 51 km | Same confirmed price. Zero offers and zero notification payloads. |
| Repeat immediately, then repeat with stale price after the cooldown | One raise in history and no duplicate notifications. |

Run each historical migration runner with `none` (expect exit 1), then
with its matching SQL file (expect exit 0) only on an isolated local cluster.
Use the documented setup for 00708 and 00739. For the receipt regression run
`cd packages/utils && ../../node_modules/.bin/vitest run fareRaiseCopy fareRaise`.
Confirm the two language namespaces agree in all three locales. A physical
push and a real driver accepting remain distinct checks.

## Proposal for review · requested intermediate stops only

Use an initial **five free minutes per ride**, pooled across intermediate
stops, then **up to ten full billable minutes per ride**. A round trip can
include the stop where the passenger asks the driver to wait for the return.
Do not bill at pickup under this rule. Preserve the separate pickup logic
in [00502](../../../supabase/migrations/00502_wait_charge_time_bands.sql).
Avoid charging twice for time already included in another fare component.

Use the service's waiting rate frozen at confirmation. Show the rate,
grace time and maximum charge in CUP before the rider requests the trip.
The examples use 100 CUP/min only to test the driver's suggestion. They
do not set the rate. Require explicit price review before implementation.

| Combined eligible stop time | Billable minutes | Illustrative additional CUP |
| --- | ---: | ---: |
| 4:59 or 5:00 | 0 | 0 |
| 5:59 | 0 | 0 |
| 6:00 | 1 | 100 |
| 3:00 then 5:00 | 3 | 300 |
| 15:00 or 30:00 | 10 | 1,000 |

- Count only mutually confirmed waits at an agreed stop inside the arrival
  boundary. Neither a traffic jam, an app restart nor a driver tap alone
  starts a paid interval. Never charge while consent or location is uncertain.
- Use server times. End at the first confirmed departure, resumed journey,
  cancellation or completion. Deduplicate event retries, union overlapping
  intervals, sum seconds, subtract the grace once, then floor to minutes and cap.
  Never infer an open-ended fee from a missing stop event. Route disputes to
  review. Do not force the driver to wait after the cap.
- If pickup or travel time already accounts for the same seconds, exclude
  them before calculating the supplement. Show a separate line in the
  quote explanation, rider and driver receipts and admin detail. A missing
  rate, missing consent or an older client without disclosure disables this
  charge. Preserve every existing booking's snapshot.

Before coding, review access, money, dispatch and schema. Verify time-band
boundaries, GPS loss, role changes, currency rounding, late events, duplicate
requests and simultaneous completion. Compare competitor quotes and rider
cancellations separately from price acceptance. Obtain explicit commercial
approval and update the fare FAQ only when the actual policy changes.
