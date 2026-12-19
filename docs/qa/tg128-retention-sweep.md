# TG-128: what `anonymize_old_rides()` clears, table by table

The privacy policy (00788) says that after 2 years a ride leaves the history and loses its
addresses and notes, and that payment and wallet records are kept. This sweep lists every table
that references `rides(id)` in `supabase/migrations` (latest definition wins) and decides, for
each text column that can hold an address, a place, a name, a phone or a free note, whether the
routine clears it.

Scope of the routine: rides created more than 730 days ago with status `completed`, `canceled` or
`disputed`. A related row is cleared only when the row itself is closed; an open one is skipped and
the next run picks it up. Ids, people (user ids), statuses, codes, money columns, times and the
ledger are never touched. A second run clears 0 (rehearsal: `supabase/tests/00792/run.sh`).

## Cleared

| Table (migration) | Closed when | Column | Decision |
|---|---|---|---|
| `rides` (00001…) | the ride itself | `pickup_address`, `dropoff_address` | `'ANONYMIZED'` (00427) |
| | | `pickup_notes`, `dropoff_notes`, `cancellation_reason`, `share_token` | NULL |
| | | `passenger_name`, `passenger_phone` | NULL, by the 00769 guard in the same UPDATE |
| `ride_waypoints` (00029) | always | `address` | `'ANONYMIZED'` (NOT NULL) |
| `delivery_details` (00014…00505) | always | `pickup_description`, `dropoff_description`, `notes`, `special_instructions`, `package_description`, `recipient_name`, `recipient_phone`, `delivery_otp` | NULL |
| `ride_disputes` (00038, 00104) | `resolved_rider`, `resolved_driver`, `closed` | `description` | `'ANONYMIZED'` (NOT NULL) |
| | | `respondent_message`, `resolution_notes`, `admin_notes` | NULL |
| `lost_items` (00041) | `returned`, `closed` (the statuses outside the active-item index) | `description` | `'ANONYMIZED'` (NOT NULL) |
| | | `driver_response`, `return_location`, `return_notes`, `admin_notes` | NULL |
| `incident_reports` (00001) | `resolved`, `dismissed` | `description` | `'ANONYMIZED'` (NOT NULL) |
| | | `resolution_notes` | NULL |
| `ride_messages` (00005, 00202) | always (the chat closes with the ride, 00653) | `body` | `'ANONYMIZED'` (NOT NULL, length 1..2000) |
| `support_tickets` (00014, 00663) | `resolved`, `closed` | `subject` | `'ANONYMIZED'` (NOT NULL) |
| | | `description` | NULL |
| `ticket_messages` (00014) | its ticket is closed | `message` | `'ANONYMIZED'` (NOT NULL) |
| `sms_log` (00032) | always | `phone`, `message_body` | `'ANONYMIZED'` (NOT NULL) |
| `guest_ride_sms_claims` (00770) | always | `body` (driver's name, plate, share link) | NULL |
| `driver_cancellations` (00726) | not under review, or reviewed | `note`, `review_note` | NULL |
| `reviews` (00001) | always | `comment` | NULL; `trg_update_rating_avg` recomputes from the same ratings |
| `cancellation_rating_events` (00372) | always | `reason` | NULL; its trigger recomputes from the same values |
| `poi_import_queue` (00584) | `done`, `failed` (a pending venue is still curated) | `name` (the place the passenger typed) | `'ANONYMIZED'` (NOT NULL) |

Kept in the rows above: `ride_disputes.reason` and `resolution` (codes), `lost_items.category`,
`support_tickets.category`, `driver_cancellations.reason_code`, all statuses, fees and refunds.

## Kept, with the reason

| Table | Column | Why it stays |
|---|---|---|
| `rides`, `ride_location_events` | coordinates | Not an address or a note; the ride keeps its coordinates since 00427 (already in the PR). |
| `ride_disputes`, `incident_reports` | `evidence_urls`, `respondent_evidence_urls` | Storage URLs, the same open question as the delivery photos: clearing the URL orphans the object. |
| `lost_items` | `photo_urls` | Same as above. |
| `delivery_details` | `delivery_photo_url`, `pickup_photo_url` | Same open question (00792 header). |
| `ride_transitions` (00001) | `reason`, `metadata` | No trigger or function writes them (both INSERTs in the migrations write only the statuses and the actor). |
| `cancellation_penalties` (00010) | `reason` | Fixed system texts ("Penalización por cancelación múltiple"). |
| `stuck_ride_alerts` (00538) | `details` | Status and two numbers. |
| `validation_events` (00079) | `properties` | Product telemetry from the driver app (ids, seconds, flags). |
| `share_access_log` (00097) | `user_agent`, `ip_hash`, `share_token` | No address, place, name, phone or note; the token is already cleared on the ride. |
| `admin_promo_audit_log` (00322) | `notes` | Staff audit of a promotion, not text about the ride. |
| `payment_intents`, ledger, wallet | all | Money records, kept on purpose (the policy says so). |
| `ride_pricing_snapshots`, `promotion_uses`, `tips`, `corporate_rides`, `ride_splits`, `ride_offers`, `partner_coupons`, `ride_assist`, `ride_service_proposals`, `missed_ride_auto_apologies`, `dead_driver_releases`, `ride_fare_raises`, `ride_driver_exclusions` | no free text | Ids, codes, numbers and times only. |

None of the kept columns is an address or a note of the ride, so the privacy text in 00788 and
the app fallbacks does not change.

## Open

- The photo URLs (deliveries, disputes, lost items) keep images that can show a door or a person.
  Deleting them needs a Storage job; to decide with the owner.
- Tables that hold a ride id without a foreign key (for example `rpc_attempt_log.target_id`,
  `admin_actions.target_id`) are outside this sweep.
