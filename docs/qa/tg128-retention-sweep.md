# TG-128: what `anonymize_old_rides()` clears, table by table

The privacy policy (00788) says that after 2 years a ride leaves the history and loses its
addresses and notes, and that payment and wallet records are kept. This sweep lists every table
that references `rides(id)` in `supabase/migrations` (latest definition wins) and decides, for
each text column that can hold an address, a place, a name, a phone or a free note, whether the
routine clears it.

**How a column is classified (round 5).** By its producers, not its name. For each text, varchar
or jsonb column, every writer in `supabase/migrations`, `supabase/functions`, `packages/api` and
the apps was looked up. A column counts as a code only when every writer is held to a fixed
catalog by a CHECK, an enum, a foreign key to a catalog table or a check in the RPC. The first
sweep called `rides.excess_distance_reason` and `driver_cancellations.reason_code` codes from their
names; both take typed text (see "Mixed" below), and the cross-review found addresses and phones
in them after two runs.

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
| `business_claims` (00875), by 00879 | `resolved`, `rejected` | `description`, `answer` | `'ANONYMIZED'` (NOT NULL, 10..2000 letters; a closed claim has an answer by CHECK) |
| `business_corrections` (00875), by 00879 | always | `reason` | `'ANONYMIZED'` (NOT NULL). A correction that comes from a dispute has a copy of its `resolution_notes` |
| `ride_dispute_escalations` (00673), by 00879 | not `pending`, and its dispute is closed | `reason` | `'ANONYMIZED'` (NOT NULL, 5..1000 letters). It becomes the `resolution_notes` of the dispute |
| `admin_actions`, by 00879: only the copies of the notes above | its dispute or its claim is closed; a correction, always | `reason` of `business_correction`, and of everything about a `business_claim` or a `ride_dispute` | NULL. Who, when, what and the amounts stay |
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

Kept in the rows above: `ride_disputes.reason` and `resolution`, `support_tickets.category` (see
"Open": no DB catalog), `lost_items.category` (CHECK `chk_lost_item_category`, 00041), all
statuses, fees and refunds.

## Mixed: kept only when the value is an exact code

| Column | Producers (evidence) | Catalog kept | Otherwise |
|---|---|---|---|
| `rides.excess_distance_reason` (00267) | `driverService.setExcessDistanceReason` → RPC `set_excess_distance_reason` (not in git, created in production). Its only caller, `apps/driver/src/components/ExcessDistanceSheet.tsx:62`, sends a key or `other: ${otherText.trim()}`. No CHECK. | `extra_stop`, `street_blocked`, `destination_changed`, `traffic_long_detour`, `other` (the sheet's keys) | NULL, in the rides UPDATE and its recovery predicate; counter `excess_reasons_cleared` |
| `driver_cancellations.reason_code` (00726) | `_driver_cancellation_record` (00726:315) stores `NULLIF(p_reason, '')` with no check; `cancel_ride` passes the reason it received, and the compatible path takes free text. The 00726 backfill copies `rides.cancellation_reason_code` (CHECKed). | the 13 codes of `rides_cancellation_reason_code_chk` (00726:46) | NULL once the record is out of review (`NOT needs_review OR reviewed_at IS NOT NULL`); counter `driver_cancel_reasons_cleared` |

## `rides`: every text and jsonb column

| Column | Producers | Decision |
|---|---|---|
| `pickup_address`, `dropoff_address` | the passenger (createRide), geocoders | `'ANONYMIZED'` |
| `pickup_notes`, `dropoff_notes` (00578) | the passenger types them | NULL |
| `cancellation_reason` | `cancel_ride` p_reason, the admin panel, cron literals | NULL |
| `share_token` | server (00097) | NULL |
| `passenger_name`, `passenger_phone` (00769) | the requester types them | NULL, by the 00769 guard |
| `excess_distance_reason` | see "Mixed" | code or NULL |
| `cancellation_reason_code` (00486) | CHECK `rides_cancellation_reason_code_chk` | kept (code) |
| `service_type` | FK `rides_service_type_fk` to `service_type_configs.slug` (00154) | kept (code) |
| `status`, `payment_method` | enums | kept |
| `payment_status` | CHECK (00104, 00205) | kept |
| `finished_via` | CHECK `rides_finished_via_chk` (00697) | kept |
| `gps_override_target` | CHECK `('pickup','destination')` (00783) | kept |
| `ride_mode` (00058) | the apps send `'passenger'` or `'cargo'`; server literals; **no CHECK in git** | kept, see "Open" |
| `driver_gps_status` | SECURITY DEFINER RPCs with literals (00522, 00660, 00753); column not created in git, constraint unknown | kept, see "Open" |
| `rider_preferences` jsonb (00046) | the apps send `RidePreferences` (booleans and enums); `createRideSchema` accepts any record | kept, see "Open" |

## Other ride tables: columns checked by producer

| Column | Producers | Decision |
|---|---|---|
| `driver_cancellations.from_status`, `kind`, `review_reason` | `p_ride.status::text`; CHECKs (00726) | kept (code) |
| `cancellation_rating_events.role_at_event` | `cancel_ride`: `CASE … 'customer' ELSE 'driver'` (00372) | kept (code) |
| `ride_disputes.priority` | CHECK (00607); the insert guard forces `'normal'` | kept (code) |
| `poi_import_queue.endpoint`, `status` | CHECKs (00584) | kept (code) |
| `guest_ride_sms_claims.outcome` | CHECK (00770) | kept (code) |
| `stuck_ride_alerts.reason` | CHECK (00538) | kept (code) |
| `ride_offers.status`, `ride_service_proposals.status`, `missed_ride_auto_apologies.outcome` | CHECKs (00120, 00628, 00681) | kept (code) |
| `ride_service_proposals.from_service_type`, `to_service_type` | service slugs written by `admin_change_ride_service` | kept (code) |
| `partner_coupons.code`, `redeemed_via` | server-generated code; CHECK | kept |
| `sms_log.event_type` | Edge Function callers pass fixed labels (`send-sms`, `event_type || 'unknown'`) | kept |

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
  `admin_actions.target_id`) are outside this sweep, but for the three kinds of `admin_actions` above.
  Its `reason` still copies other notes that this routine clears where they were written: the
  incidents and the lost items (00673), the cancellation of a ride by an admin (00485) and the review
  of a driver's cancellation (00726).
- An undelivered parcel (00873) keeps free text that is written nowhere else: `business_parcels.note`
  (the driver) and `instructions` (support), and `business_returns.reason`. `admin_actions` copies what
  support writes. Its events (`business_parcel_events.data`) go a year after the parcel ended.
- Columns whose every producer in the code writes a code, but with no catalog in the database:
  `ride_disputes.reason` (the apps send `DisputeReason`; no CHECK), `ride_disputes.resolution`
  (`process_dispute_refund`, 00187, maps unknown values to `'closed'` and stores them; admin only),
  `support_tickets.category` (the apps send `TicketCategory`; no CHECK; 00681 writes
  `'ride_issue'`), `rides.ride_mode`, `rides.rider_preferences`, `delivery_details.package_type`,
  `package_category`, `delivery_vehicle_type` (no CHECK found in git). Free text there needs a
  direct API call by the person who owns the row. Not cleared here; the fix is a CHECK (or this
  routine's keep-the-code rule) in a follow-up. `rides.driver_gps_status` and the RPC
  `set_excess_distance_reason` exist only in production; their definitions should be read from
  `pg_get_functiondef` / `pg_constraint` before deciding.
