# TG-147: who changed what in the admin panel

Date: 2026-12-15. Panel audit of 2026-12-08, N16. One implementation PR for `/audit`.
Repository baseline `origin/master` = `abe502b1b`. This is a plan only. Claude coordinates the opposite-model
plan review before implementation. Review as **access and money** (`docs/review/areas.json:139,158`).
Read `docs/review/{general,access,money}.md` and `CLAUDE.md:101,502,3179,3221,3265,3314,3997,4759,5558,5662`.

## Goal

An administrator investigating one Havana day can isolate the recorded person, action and object across
all pages, open the right record, recognize automated activity and compare the recorded values. For a
money action, show the ledger movement only when the audit row links to it explicitly (defined in
section 5). **The current `adjust_wallet` writer does not persist a transaction link**, so those rows
show the recorded reason and "Sin vínculo con el movimiento", with no amount, sign or balance. Nothing is
inferred by account, amount, time, actor or reason.

## Evidence and scope

- `apps/admin/src/app/audit/page.tsx:15–48,121–194` keeps two date filters and a fixed page of 20.
  The sort control changes state without changing the request. A full last page enables Next.
  `packages/api/src/services/admin.service.ts:655–682` sends the lower date verbatim at **671** and
  converts the upper one through host-local date arithmetic back to a bare date at **675–677**.
  Postgres can read both as UTC. The separate `audit_log` method at `:643–649` is not this feed.
- The December 8 report predates TG-144 (`0b4538b34`) and TG-145 A (#1532, `abe502b1b`).
  `page.tsx:53–79` already uses `labelFor`, `AUDIT_ACTION_LABEL`, `AUDIT_TARGET_LABEL` and `PersonCell`.
  The target is plain text with a truncated ID. Reason and date are the only other columns (`:83–102`).
  Keep the left embed at `admin.service.ts:666`, including role, and the fallbacks, platform handling,
  current role and link in `apps/admin/src/components/data/PersonCell.tsx:9–54`.
  `packages/types/src/admin.ts:44–55` already carries both JSON objects. See
  `docs/superpowers/plans/2026-12-14-tg145a-panel-people.md:52–72` for its previous read checks.
- The map in `apps/admin/src/lib/labels.ts:202–316` covers 84 action codes, including two withdrawal
  labels. The four vehicle actions and `vehicle` from migration 00745 are missing. Unknown values fall
  back to “Otro” (`:462–478`). Preserve that behavior. No new language switcher, record pages,
  access grants, database changes, background jobs, financial writes, exports or mobile changes.

### Storage and read access

Throughout, `NNNNN:line` identifies the unique `supabase/migrations/NNNNN_*.sql` file in this checkout.
These are repository definitions. No deployed data, grants, plans or RPC bodies were inspected.

- `00001_initial_schema.sql:450–460` defines `id` (UUID PK, generated), `admin_id` (required UUID FK
  to `users.id`), required text `action`, `target_type`, `target_id`, nullable JSONB `old_values` and
  `new_values`, nullable text `reason`, and required `created_at` (timestamptz, `now()`). Keys and slugs
  are valid object IDs. There is no `details`, event-time actor role or ledger FK. The obsolete freeze
  insert at `00211:172` was replaced at `00430:20–39`. No later column change found.
- `00001:535,617–618` enables RLS, restricts SELECT to admins and direct INSERT to admins with their
  own ID. `00606:147–160` removes old heartbeat rows, adds time indexes and changes `aa_select` to
  `(SELECT public.is_admin())`. `00592:33–47` rejects a missing subject and tests the current role.
  `00109:14–15` covers the admin read of `users`. `00001:574–577` covers wallet accounts and both
  ledger tables. `00627:49–51,77–82` removes money write paths. Keep the shared authenticated client
  and those policies. A direct audit insert alone cannot certify that a financial operation happened.
- `packages/utils/src/adminPanelAccess.ts:20–90,135–148,197–229` controls routes and `audit.read`.
  The role cookie and UI checks are presentation only. Gate all audit, suggestion and enrichment
  requests on the allowed panel role, discard results on role changes and keep RLS authoritative.

| Panel role | Opens `/audit` and reads `admin_actions` | Other relevant access |
| --- | --- | --- |
| `super_admin` | Yes, all rows | Actor lookup and admin ledger reads |
| `admin` | Yes, all rows | Same reads. Do not call super-admin-only `list_team` (`00661:16–18`) |
| `operator` | No, no direct rows | Limited account history through `ops_account_history`, up to 50 specified account decisions (`00738:86–109`, `00668:69–82`). May be the recorded actor |
| `marketing` | No, no direct rows | No audit feed or account history RPC access. Ability to read some people does not grant audit access |

No permissions change. A missing actor embed keeps the parent action visible. Neither a missing embed
nor a missing name establishes automation. The name and role come from the **current** user record.

### Filter cost

| Predicate before paging | Evidence and decision |
| --- | --- |
| Date range or chronological scan | `00606:156–157` indexes `created_at DESC`. Keep the column bare. Resolve both bounds in the service. |
| One person | Equality on `admin_id` uses the leading key of `(admin_id, created_at DESC)` (`00606:154–155`). Search names separately, then select an ID. |
| One object | Exact text `target_id` can use `(target_id, created_at DESC)` (`00738:83–84`). Combine with type to disambiguate. Preserve case for non-UUID keys. |
| Action or type alone | Equality works today. No matching leading index found. Postgres may filter a time scan or scan and sort. If measured latency warrants it, consider `(action, created_at DESC)` or `(target_type, created_at DESC)` separately. |
| Name suggestions | A bounded substring lookup on `users.full_name` can scan users. No matching trigram index found. Debounce, limit results, allow exact ID, and consider a trigram index only after measurement. |

The PK handles event identity. The time indexes do not guarantee the secondary ID ordering or cheap
exact counts. Keep optional counts independent and allow date narrowing. Any index is a separate
migration decision. `CLAUDE.md:4759–4770` documents the earlier timeout and heartbeat growth.

## Design and acceptance by finding

### 1. Havana calendar dates

Use the convention in `00479:19–22,44–45` with the clock correction in `00670:38–55`.
`packages/utils/src/date.ts:6–30` uses Intl with `America/Havana` and the project's temporary
`America/Santo_Domingo` rule through the November 2027 change. Keep `formatAdminDate`
(`apps/admin/src/lib/formatDate.ts:6–10`) for display. Do not embed an offset or use the host timezone.

`apps/admin/src/app/reviews/page.tsx:134–135` and `admin.service.ts:595–598` use
`havanaDayRangeUtc`. Its noon probe (`date.ts:290–328`) misses the first midnight of a repeated hour
(`packages/utils/src/__tests__/date.test.ts:297–305`). For audit, use the existing
`havanaLocalToUtcIso` (`date.ts:360–387`, also `apps/admin/src/app/announcements/page.tsx:53–57`)
at local `T00:00` for each bound. Advance the inclusive end **calendar date** by one using UTC calendar
components before converting it. This selects the first repeated midnight and the first valid instant
on a skipped midnight. Keep shared helpers unchanged. Send `gte` start and `lt` next start independently.
Validate real dates, allow either endpoint to be cleared, and show a translated error for a reversed
range without querying it. Label the controls as Cuba time. Acceptance and tests A1/S1 below.

### 2. Person, action and object filters

- In the existing `FilterBar`, offer a recorded-person picker by name or full UUID. Query only
  `users(id,full_name,role)` after a 300 ms debounce and two characters, ordered by name then ID, up to
  ten suggestions plus a refine hint. Escape literal patterns (`packages/api/src/services/_search.ts:3–6`),
  handle PostgREST's star wildcard explicitly, use a single column predicate, and never interpolate
  raw text into an OR expression. Show translated roles and a distinguishing ID fragment. Accept
  a pasted UUID even without a name, and offer the platform account explicitly. Do not restrict to
  today's staff roles. Selection sends `admin_id = ID`, typing alone never filters a partial page.
- Action and object type selects use the localized catalog below. A separate object ID or key
  input applies a trimmed exact `target_id` on submit. Each predicate is optional. Keep full IDs
  accessible from the row for reuse. Combine all filters with AND. Share the predicate builder
  between rows and totals. Never query by a translated label, cast all targets to UUID, or fetch
  all history to populate options.
- Reset to page zero on apply, clear, size or sort change. Clear all also cancels pending lookups,
  empties drafts and resets the active count. Distinguish empty history, no matches, lookup failure
  and list failure. Keep retry. Verify A2/S2 including stale responses and duplicate names.

### 3. Localized actions and target records

Extend TG-144's maps and `admin.json` files using the catalog below. Keep actor and object links
independent. Use a Next Link only for a permitted action/type pair and a valid full UUID, with a
fixed route prefix. Unknown actions, malformed IDs, deleted accounts and absent detail routes stay
plain text. Show the translated object type and a readable ID, with the full identifier available
in the disclosure. Never turn arbitrary text into a route. Do not wrap the row in a link. Check S3/L1.

### 4. Automatic actions and attribution

- `00007:36–55` seeds the platform identity. Reuse `PLATFORM_USER_ID` from `PersonCell.tsx:9–10`.
  `supabase/functions/auto-admin/index.ts:13,80,106,123,139` writes four `auto_*` actions as this
  UUID with `new_values.auto=true`. `auto_admin_runs` (`:159–177`) records run summaries separately.
  `00606:109–139` and `00666:227–235` substitute the platform ID when the JWT subject is absent.
  Automated telemetry updates are skipped (`00606:121–127`, `00730:49–65`). The one-time document
  and vehicle repairs (`00709:85`, `00745:240`) also use the platform ID.
- Display the translated “Automático” badge for the platform ID or the exact known automated codes
  (the four above and `support_shift_auto_off`). The latter stores the affected staff user's ID in
  **both** fields (`00683:694–700`). Keep that person's link and label them as the affected employee.
  A no-subject write may also be maintenance. The badge denotes system attribution, without claiming
  a specific cron job. Never infer from a role, free text, a code prefix or arbitrary JSON alone.
- `team_invite_accepted` records the **inviter** in `admin_id` and the accepting account in `target_id`
  (`00661:558–563`, `00664:411–416`). Label the inviter and link the accepting user. The person filter
  always means recorded `admin_id`. “Platform” therefore excludes the staff-ID auto-close case.
- Keep generic row history (`00001:462–494`, `00576:91–132`) separate. A wallet update or ride trigger
  in `audit_log` does not by itself establish an admin action. No union with logs or run summaries. Check S4.

### 5. Before, after and signed adjustments

Give each row a keyboard-accessible change disclosure in both table and card layouts. Show the signed
adjustment summary without expanding. Inside, show translated field names, Before and After side by
side or stacked, plus the full escaped reason as a separate field. Keep a visible unavailable state
even on rows with neither snapshot. Never fabricate a prior status from the verb or current record.

- Compare the union of allowed fields actually present on each side. Distinguish absent (“No registrado”),
  explicit null (“Sin valor”), false, zero and an empty string. Show unchanged recorded values where
  useful, including notes-only actions. A proposal is a proposal. Label its second side accordingly.
  Treat unrecognized shapes as unavailable. Do not parse arbitrary prose in `reason` into snapshots.
- Use an action-specific allowlist for statuses, roles, levels, booleans, counts, dates, service types,
  amounts, payment method and typed bonus results from the catalog. Translate known enums using existing
  labels or status registries. Use localized numbers and units. Keep the recorded reason as data.
  Restrict config `value` to reviewed public scalar keys, initially numeric `driver_approval_bonus_cup`
  (`00691:330–331`). Respect `redacted` first. Show “Valor protegido” for sensitive, unapproved or
  nested values. No hashes, raw JSON, contact details from snapshots, paths, plates, invitation data,
  free-form nested objects or deletion identity fields in the DOM, tooltips, URLs or logs. Expose safe
  fields from mixed snapshots and explicitly mark withheld values. Actor fallbacks stay as in TG-145.
  Verify S5/L1 and the adjustment checks below.

#### What the ledger proves

`admin_adjust_wallet` in `00468_anchor_leakage_fixes.sql:18–64,73–97` takes signed integer CUP,
rejects zero, and writes one posted `adjustment` transaction and an entry with `transaction_id`,
`account_id`, signed `amount` and `balance_after`. The idempotency key is `admin_adjust:` plus a
**fresh random UUID**. Both `reference_id` and `created_by` point to the admin. The description is
the reason. The RPC returns the transaction ID, amount and new balance to the caller, but the audit
insert only stores admin, `adjust_wallet`, `wallet_account`, account ID and reason. Neither the return
object nor the positive-only anchor metadata is an audit snapshot. The form signs credits and debits
at `apps/admin/src/components/ui/AdjustWalletModal.tsx:84–97,192`. Commission refunds routed through
this RPC (`00211:415–427`) inherit its audit shape.

`00001:181–204,450–460` gives all three rows transaction-stable `now()` defaults, the unique key on
transactions and entry indexes by account/time and transaction. There is **no unique constraint** relating an event to a posting, so this PR never correlates
by account, time, actor, amount or reason (coordinator decision 1, plan review P1-01).

**Explicit link, the only accepted kind.** A ledger transaction is linked to an audit row only when one
of these holds, read from the audit row itself:

1. The audit payload stores the transaction ID: a paid dispute's `refund_transaction_id` (`00673:698`).
2. The transaction's idempotency key is a deterministic function of the audit row's own `target_id`:
   `gift_reversal:<target_id>` for a gift reversal (`00468:342–371`) and `recharge:<target_id>` for an
   approved recharge (`00211:223`).

`reference_id` and `created_by` point to the admin, not to the event, so they are never a link. Random
keys (`admin_adjust:<uuid>`, `admin_gift:<random>`) are never a link.

For a linked row, read that one transaction and its entries by ID or exact key in one bounded batch per
page (`in` filter, at most 20 keys per request), require `status=posted` and a complete response, and
show each entry's signed amount, `balance_after − amount` before and `balance_after` after, in CUP, with
the label "Movimiento vinculado". A transfer keeps its two entries; never fold them into one signed change.
A missing, duplicated or incomplete read shows "Monto y sentido no disponibles" and offers retry, without
hiding the action or changing its count. Late responses after navigation are ignored.

**Validation per action (plan review round 2, P1-01).** A link is shown only after the transaction and its
entries are proven to belong to that event and its accounts; any mismatch shows "Monto y sentido no
disponibles", never another movement:

| Action | Link | The transaction must | The entries must |
| --- | --- | --- | --- |
| Paid dispute refund | `refund_transaction_id` in the audit payload | be `posted`, of the type the dispute writer uses, with its reference pointing to the audit row's dispute (`target_id`) when the writer sets one | include a credit to the wallet account of that dispute's rider, of the recorded `refund_amount_trc` |
| Gift reversal | key `gift_reversal:<target_id>` | be `posted` and carry exactly that key | be two opposite entries on the accounts of the transfer's receiver (debit) and sender (credit), as stored on `wallet_transfers` row `target_id` |
| Approved recharge | key `recharge:<target_id>` | be `posted` and carry exactly that key | include a credit to the wallet account of the recharge request's user |

Before coding, confirm each writer's type and reference fields against the live function bodies (read
only, `pg_get_functiondef`) and write them into the evidence. An action whose writer cannot be confirmed
stays unlinked. The accounts are resolved from the target record (dispute, transfer or recharge request)
in the same bounded batch, never from the ledger itself.

Negative acceptance, all showing the unavailable state without hiding the row: an explicit ID that points
to a different `posted` transaction (another dispute's refund, an `adjustment`); a matching key whose
entries hit accounts that are not the expected ones; a transaction that is not `posted`; an amount that
differs from the recorded refund; and a target record that cannot be read.

Every `adjust_wallet` row, current or historical, has no explicit link: it shows the recorded reason and
"Sin vínculo con el movimiento", with no amount, sign or balance, and makes no ledger read.

4. Other writers have different evidence. `reverse_gift` has a deterministic
   `gift_reversal:<transfer_id>` and two opposite entries (`00468:342–371`). Approved recharge uses
   `recharge:<request_id>` (`00211:223`, `Admin:1733–1771`). Gift credits use `admin_gift:<random>`
   (`00415:161–184`). A paid dispute records `refund_amount_trc` and `refund_transaction_id`
   (`00673:698`), a proposed one only `suggested_trc`. Display recorded amounts with their own units
   and meaning. Show only explicitly linked transactions. Do not assign a single signed change to a transfer,
   and do not treat a proposal as money paid.

**Decision for review.** If the requirement is authoritative signed data on every new adjustment,
the durable fix is a separately approved migration to the live RPC body, writing the transaction ID,
signed amount, unit and both balances in the same audit insert and transaction. Preserve caller checks
and financial behavior, require a numbered rehearsal and tolerate older rows. No such migration or
backfill is in this PR. If only explicit links are acceptable, keep the unavailable state for unlinked
rows and flag the remaining acceptance gap. Never claim all historical rows are recoverable.

## Action, translation, target and payload catalog

Each row gives `action`, the `audit.action_<code>` texts in es, en and pt, stored `target_type`,
destination, payload and source line. The existing translations are in
`packages/i18n/src/locales/{es,en,pt}/admin.json:967–1102`. Keep them and add the four vehicle rows
and `audit.target_vehicle` (“Vehículo” / “Vehicle” / “Veículo”). Use both registries for the filters.
There are 86 codes with identified writes, including one-time repairs, plus two legacy withdrawal
labels. This inventories code, not distinct values observed in production. `action_investigate_incident`
and `action_resolve_incident` are locale keys without corresponding writes. The actual suffixes
are constrained at `00673:318`. `00273:35–48` removes the withdrawal RPC and settings.

**Destinations.** Substitute the validated full `target_id` for `[id]`. Under `apps/admin/src/app/`,
U = `users/[id]/page.tsx:119`, D = `drivers/[id]/page.tsx:197`, R = `rides/[id]/page.tsx:111`,
I = `incidents/[id]/page.tsx:94`, C = `cancellations/[id]/page.tsx:68` and B =
`businesses/[id]/page.tsx:60`. The URL omits `/page.tsx`. T = `/support?ticket=[id]`, which opens
the exact ticket even outside the current list (`support/page.tsx:103–122`). “none” means no direct record link.
A driver cancellation is a different object from a cancellation review. `grant_grace_trips` stores
a user ID despite its type. A wallet account ID is neither a user nor a corporate account ID.
Related driver IDs in document or vehicle snapshots do not identify the target record.

**Payload.** `old_values → new_values`, ∅ = absent. R in the payload column means the writer supplies
`reason` (possibly null), alone when both JSON sides are absent. Unmentioned fields are absent.
`Admin`, `Corp` and `CMS` mean `packages/api/src/services/{admin,corporate,cms}.service.ts` respectively.
`Auto` and `Delete` mean `supabase/functions/{auto-admin,admin-delete-pending-account}/index.ts`.
Line numbers identify the effective insert or its patch. For example `00691:208–213` extends `00672`,
`00732:236–260` patches ticket reply and status notifications, and `00764:50` supersedes `00672:305`.
When following function bodies, include the later text patches. The gift guard (`00631:304–320`),
ride staff gates (`00671:140–215`), block and sanction checks (`00673:84–132`) and canceled-driver
exclusions (`00753:217–239`) leave the corresponding insert shapes below intact. The config trigger
at `00606:103–144` replaces `00159` and `00603` while retaining the redaction helper.

| Action | es | en | pt | Target | Link | Recorded data | Source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `approve_driver` | Aprobó conductor | Approved driver | Aprovou motorista | `driver_profile` | D | status → status, optional bonus (status, paid amount_cup and transaction_id) + R | 00672:243, 00691:134,208 |
| `reject_driver` | Rechazó conductor | Rejected driver | Rejeitou motorista | `driver_profile` | D | status → status + R | 00672:243 |
| `suspend_driver` | Suspendió conductor | Suspended driver | Suspendeu motorista | `driver_profile` | D | status → status + R | 00672:243 |
| `auto_approve_driver` | Aprobación automática de conductor | Driver approved automatically | Aprovação automática de motorista | `driver_profile` | D | ∅ → auto, selfie_gated=false | Auto:80 |
| `log_driver_outreach` | Registró contacto con conductor | Logged contact with driver | Registrou contato com motorista | `driver_profile` | D | ∅ → channel, outreach_id | 00672:437 |
| `verify_document` | Aprobó documento | Approved document | Aprovou documento | `driver_document` | none | R (review message) | 00764:50 |
| `reject_document` | Rechazó documento | Rejected document | Rejeitou documento | `driver_document` | none | R (review message) | 00764:50 |
| `reopen_document` | Reabrió revisión de documento | Reopened document review | Reabriu revisão de documento | `driver_document` | none | verification¹ → is_verified=false, driver_id, document_type, storage_path + R | 00709:85 |
| `upload_driver_document` | Subió documento de conductor | Uploaded driver document | Enviou documento de motorista | `driver_document` | none | ∅ → driver_profile_id, document_type | 00672:395 |
| `grant_grace_trips` | Dio viajes de gracia | Granted grace rides | Concedeu viagens de cortesia | `driver_profile` | U | R (trip delta and reason), target is user ID | 00211:380–387 |
| `vehicle_no_plate` | Marcó vehículo sin chapa | Marked vehicle as having no plate | Marcou veículo sem placa | `vehicle` | none | plate_number → plate_number, has_plate=false + R | 00745:240 |
| `approve_vehicle` | Aprobó vehículo | Approved vehicle | Aprovou veículo | `vehicle` | none | review_status, type, plate_number, driver_profile_id → review_status, chosen + R | 00745:1232 |
| `confirm_vehicle_plate` | Confirmó chapa del vehículo | Confirmed vehicle plate | Confirmou placa do veículo | `vehicle` | none | review_status, type, plate_number, driver_profile_id → review_status, chosen + R | 00745:1232 |
| `reject_vehicle` | Rechazó vehículo | Rejected vehicle | Rejeitou veículo | `vehicle` | none | review_status, type, plate_number, driver_profile_id → review_status, chosen + R | 00745:1232 |
| `approve_redemption` | Aprobó retiro | Approved withdrawal | Aprovou saque | `wallet_redemption` | none | Legacy labels only, payload unverified | labels.ts:214–215, 296 |
| `reject_redemption` | Rechazó retiro | Rejected withdrawal | Rejeitou saque | `wallet_redemption` | none | Legacy labels only, payload unverified | labels.ts:214–215, 296 |
| `approve_recharge` | Aprobó recarga | Approved top-up | Aprovou recarga | `wallet_recharge_request` | none | R (optional), request ID only | Admin:1765 |
| `reject_recharge` | Rechazó recarga | Rejected top-up | Rejeitou recarga | `wallet_recharge_request` | none | R (optional), request ID only | Admin:1765 |
| `adjust_wallet` | Ajustó saldo | Adjusted balance | Ajustou saldo | `wallet_account` | none | R, account ID only. See ledger rules | 00468:89 |
| `freeze_wallet` | Congeló billetera | Froze wallet | Congelou carteira | `user` | U | R | 00430:37 |
| `unfreeze_wallet` | Descongeló billetera | Unfroze wallet | Descongelou carteira | `user` | U | ∅ | 00211:195 |
| `send_gift` | Envió regalo | Sent gift | Enviou presente | `user` | U | R (note), recipient | 00415:183 |
| `send_gift_on_behalf` | Envió regalo en nombre de un usuario | Sent gift on behalf of a user | Enviou presente em nome de um usuário | `user` | U | R (note or default), sender | 00468:138 |
| `reverse_gift` | Revirtió regalo | Reversed gift | Reverteu presente | `wallet_transfer` | none | R (fixed), original transfer ID | 00468:370 |
| `auto_fail_tropipay` | Pago vencido marcado como fallido | Expired payment marked as failed | Pagamento vencido marcado como falho | `ride` | R | ∅ → reason, auto | Auto:139 |
| `cancel_ride` | Canceló viaje | Canceled ride | Cancelou viagem | `ride` | R | status → status + R | 00485:82 |
| `support_offer_ride` | Ofreció viaje a un conductor | Offered ride to a driver | Ofereceu viagem a um motorista | `ride` | R | optional offer_status → driver_profile_id, mode, expires_at | 00628:978 |
| `support_assign_ride` | Asignó viaje a un conductor | Assigned ride to a driver | Atribuiu viagem a um motorista | `ride` | R | status → status, driver_profile_id + R | 00628:1117 |
| `support_change_service` | Cambió tipo de servicio | Changed service type | Mudou tipo de serviço | `ride` | R | service_type, estimated_fare_cup, discount_amount_cup → same fields + R | 00628:562 |
| `support_propose_service` | Propuso otro tipo de servicio | Proposed another service type | Propôs outro tipo de serviço | `ride` | R | service_type, estimated_fare_cup → both proposed values, proposal_id + R | 00628:552 |
| `support_release_ride` | Liberó viaje para otro conductor | Released ride to another driver | Liberou viagem para outro motorista | `ride` | R | status, driver_profile_id → status, offers_reopened + R | 00660:518 |
| `support_advance_ride` | Avanzó estado del viaje | Advanced ride status | Avançou estado da viagem | `ride` | R | status, driver_arrived_at, pickup_at → same fields, wait_minutes, wait_cup + R | 00660:627 |
| `support_complete_ride` | Completó viaje | Completed ride | Concluiu viagem | `ride` | R | status → status, preview, final_fare_cup, payment_method, cash_amount_cup, wallet_amount_cup + R | 00660:727–736 |
| `support_take_ride` | Tomó viaje para asistirlo | Took ride to assist it | Assumiu viagem para dar suporte | `ride` | R | owner_id → owner_id | 00683:982 |
| `support_shift_on` | Inició turno de soporte | Started support shift | Iniciou turno de suporte | `support_staff` | U | on_shift, whatsapp_phone → both, handed_over, kept, picked_up | 00683:313 |
| `support_shift_off` | Terminó turno de soporte | Ended support shift | Encerrou turno de suporte | `support_staff` | U | on_shift, whatsapp_phone → both, handed_over, kept, picked_up | 00683:313 |
| `support_shift_number` | Cambió su número de soporte | Changed their support number | Mudou seu número de suporte | `support_staff` | U | on_shift, whatsapp_phone → both, handed_over, kept, picked_up | 00683:313 |
| `support_shift_auto_off` | Turno de soporte cerrado por inactividad | Support shift closed for inactivity | Turno de suporte encerrado por inatividade | `support_staff` | U | on_shift, missed_in_a_row → on_shift=false, handed_over, kept | 00683:694 |
| `missed_rider_contacted` | Contactó a pasajero sin conductor | Contacted rider left without a driver | Contatou passageiro sem motorista | `user` | U | ∅ → contact_id, grant_id, promotion_code, last_failed_ride_id, coupon_reason | 00674:432 |
| `incident_investigating` | Pasó incidente a investigación | Moved incident to investigation | Passou incidente para investigação | `incident_report` | I | status → status + R | 00673:318,362 |
| `incident_resolved` | Resolvió incidente | Resolved incident | Resolveu incidente | `incident_report` | I | status → status + R | 00673:318,362 |
| `incident_dismissed` | Descartó incidente | Dismissed incident | Descartou incidente | `incident_report` | I | status → status + R | 00673:318,362 |
| `auto_close_incident` | Cierre automático de incidente | Incident closed automatically | Encerramento automático de incidente | `incident_report` | I | ∅ → hours_after_resolved, auto | Auto:123 |
| `ticket_reply` | Respondió ticket | Replied to ticket | Respondeu ticket | `support_ticket` | T | ∅ → message_id, status | 00673:291, 00732:239 |
| `ticket_status` | Cambió estado de ticket | Changed ticket status | Mudou estado do ticket | `support_ticket` | T | status → status | 00673:241 |
| `lost_item_notes` | Anotó en objeto perdido | Added notes to lost item | Anotou em objeto perdido | `lost_item` | none | status → status (unchanged for notes) + R | 00673:414 |
| `lost_item_closed` | Cerró objeto perdido | Closed lost item | Encerrou objeto perdido | `lost_item` | none | status → status (unchanged for notes) + R | 00673:414 |
| `dispute_taken` | Tomó disputa | Took dispute | Assumiu disputa | `ride_dispute` | none | status → status, assigned_to | 00673:516 |
| `dispute_notes` | Anotó en disputa | Added notes to dispute | Anotou em disputa | `ride_dispute` | none | R | 00673:525 |
| `dispute_resolved` | Resolvió disputa | Resolved dispute | Resolveu disputa | `ride_dispute` | none | status → status, resolution, refund_amount_trc=0 + R | 00673:580 |
| `dispute_escalated` | Escaló disputa | Escalated dispute | Escalou disputa | `ride_dispute` | none | status → status, escalation_id, resolution, suggested_trc + R | 00673:650 |
| `dispute_escalation_refunded` | Pagó reembolso de disputa | Paid dispute refund | Pagou reembolso de disputa | `ride_dispute` | none | ∅ → escalation_id, refund_amount_trc, resolution, refund_transaction_id, escalated_by + R | 00673:698 |
| `hide_review` | Ocultó reseña | Hid review | Ocultou avaliação | `review` | none | is_visible → is_visible, incident path adds R | 00673:349,747 |
| `show_review` | Mostró reseña | Showed review | Exibiu avaliação | `review` | none | is_visible → is_visible | 00673:747 |
| `resolve_fraud_alert` | Resolvió alerta de fraude | Resolved fraud alert | Resolveu alerta de fraude | `fraud_alert` | none | ∅ → alert_type, user_id + R | 00673:784 |
| `auto_resolve_fraud` | Cierre automático de alerta de fraude | Fraud alert closed automatically | Encerramento automático de alerta de fraude | `fraud_alert` | none | ∅ → hours_elapsed, auto | Auto:106 |
| `collusion_dismiss` | Descartó caso de cancelaciones | Dismissed cancellation case | Descartou caso de cancelamentos | `cancellation_review` | C | ∅ → driver_id, customer_id, risk_score, ride_ids + R | 00488:173,207 |
| `collusion_warning` | Envió aviso por cancelaciones | Sent cancellation warning | Enviou aviso por cancelamentos | `cancellation_review` | C | ∅ → driver_id, customer_id, risk_score, ride_ids + R | 00488:173,207 |
| `collusion_reputation` | Bajó reputación por cancelaciones | Lowered reputation for cancellations | Reduziu reputação por cancelamentos | `cancellation_review` | C | ∅ → driver_id, customer_id, risk_score, ride_ids + R | 00488:173,207 |
| `collusion_reversed` | Revirtió sanción por cancelaciones | Reversed cancellation sanction | Reverteu sanção por cancelamentos | `cancellation_review` | C | R (fixed) | 00488:253 |
| `review_driver_cancellation` | Revisó cancelación de conductor | Reviewed a driver cancellation | Revisou cancelamento de motorista | `driver_cancellation` | none | pause_until, reviewed_at → pause_lifted, driver_profile_id + R | 00726:900 |
| `block_user` | Bloqueó usuario | Blocked user | Bloqueou usuário | `user` | U | R | 00629:102 |
| `unblock_user` | Desbloqueó usuario | Unblocked user | Desbloqueou usuário | `user` | U | R | 00629:102 |
| `set_user_level` | Cambió nivel de usuario | Changed user level | Mudou nível do usuário | `user` | U | R (old and new levels in text) | 00629:164 |
| `promote_user_role` | Cambió rol de usuario | Changed user role | Mudou função do usuário | `user` | U | R (reason with from and to roles) | 00291:197 |
| `delete_pending_account` | Eliminó cuenta incompleta | Deleted incomplete account | Excluiu conta incompleta | `user` | none | account summary² → ∅ + R | Delete:204,264 |
| `team_invite_created` | Invitó al equipo | Invited to the team | Convidou para a equipe | `team_invitation` | none | ∅ → email, role | 00661:380 |
| `team_invite_resent` | Reenvió invitación al equipo | Resent team invitation | Reenviou convite da equipe | `team_invitation` | none | expires_at → expires_at | 00661:413 |
| `team_invite_canceled` | Canceló invitación al equipo | Canceled team invitation | Cancelou convite da equipe | `team_invitation` | none | email, role → ∅ | 00661:444 |
| `team_invite_accepted` | Aceptó invitación al equipo | Accepted team invitation | Aceitou convite da equipe | `user` | U | role → role, invitation_id (code path adds method, account, sessions_closed) | 00661:560, 00664:411 |
| `team_role_changed` | Cambió rol en el equipo | Changed team role | Mudou função na equipe | `user` | U | role → role + R | 00661:602,635 |
| `team_member_removed` | Quitó acceso al panel | Removed panel access | Removeu acesso ao painel | `user` | U | role → role + R | 00661:602,635 |
| `approve_corporate` | Aprobó empresa | Approved company | Aprovou empresa | `corporate_account` | B | ∅ in service, fleet RPC has status → status, fleet=true + R | Corp:218, 00672:497 |
| `reject_corporate` | Rechazó empresa | Rejected company | Rejeitou empresa | `corporate_account` | B | R in service, fleet RPC has status → status, fleet=true + R | Corp:234, 00672:497 |
| `suspend_corporate` | Suspendió empresa | Suspended company | Suspendeu empresa | `corporate_account` | B | R | Corp:255 |
| `reactivate_corporate` | Reactivó empresa | Reactivated company | Reativou empresa | `corporate_account` | B | ∅ | Corp:276 |
| `set_corporate_commission` | Cambió comisión de empresa | Changed company commission | Mudou comissão da empresa | `corporate_account` | B | R (percent or reset to default) | Corp:778 |
| `approve_fleet_member` | Aprobó conductor de flota | Approved fleet driver | Aprovou motorista de frota | `fleet_member` | none | ∅ → status + R | 00672:570 |
| `reject_fleet_member` | Rechazó conductor de flota | Rejected fleet driver | Rejeitou motorista de frota | `fleet_member` | none | ∅ → status + R | 00672:570 |
| `moto_deportiva_switch` | Activó o desactivó Moto Deportiva | Turned Sport Motorcycle on or off | Ativou ou desativou Moto Esportiva | `service_type` | none | is_active → is_active, key moto_deportiva | 00679:467 |
| `moto_deportiva_add_pilot` | Agregó piloto de Moto Deportiva | Added Sport Motorcycle pilot | Adicionou piloto de Moto Esportiva | `driver_profile` | D | ∅ → pilot (true on add, false on removal) | 00679:502,517 |
| `moto_deportiva_remove_pilot` | Quitó piloto de Moto Deportiva | Removed Sport Motorcycle pilot | Removeu piloto de Moto Esportiva | `driver_profile` | D | ∅ → pilot (true on add, false on removal) | 00679:502,517 |
| `moto_deportiva_remove_subscriber` | Quitó suscrito a Moto Deportiva | Removed Sport Motorcycle subscriber | Removeu inscrito em Moto Esportiva | `user` | U | ∅ → subscribed=false | 00679:449 |
| `insert_platform_config` | Agregó ajuste de plataforma | Added platform setting | Adicionou configuração da plataforma | `platform_config` | none | ∅ → wrapped value³, key | 00606:115 |
| `update_platform_config` | Cambió ajuste de plataforma | Changed platform setting | Mudou configuração da plataforma | `platform_config` | none | wrapped value → wrapped value³, key | 00606:129 |
| `delete_platform_config` | Eliminó ajuste de plataforma | Deleted platform setting | Excluiu configuração da plataforma | `platform_config` | none | wrapped value³ → ∅, key | 00606:137 |
| `update_cms_content` | Editó contenido | Edited content | Editou conteúdo | `cms_content` | none | ∅, slug | CMS:62 |
| `update_signup_driver_bonus` | Cambió bono de código de origen | Changed signup code bonus | Mudou bônus do código de origem | `acquisition_code` | none | ∅ or driver_bonus_cup → driver_bonus_cup, code | 00666:227,232 |

¹ `00709:85–96` records `is_verified`, `verified_by`, `verified_at`, `rejection_reason`,
`verification_notes`, `face_match_score` and `liveness_passed` on the old side.

² `Delete:204–216` snapshots `user_id`, `full_name`, `phone`, `email`, `role`, `driver_status`,
`wallet_balance_total`, `wallet_held_total`, `rides_as_customer`, `rides_as_driver` and `created_at`.
Use only non-identifying status and count fields in this view.

³ `00603:51–64,109–120` wraps non-secret data in `value` and protected data in `redacted=true`
and `sha256_12`. Migration 00603 also scrubbed older copies. Treat the marker as authoritative.

### Additional copy

Use `admin` namespace keys for every new control, accessible name, empty state, retry, field and
value label. Reuse existing text when it fits. Keep neutral Cuban Spanish in tú. No dash punctuation.
A minus sign in an amount is mathematical. The principal new strings under `audit` are below.

| Key | es | en | pt |
| --- | --- | --- | --- |
| cuba_time | Hora de Cuba | Cuba time | Horário de Cuba |
| person | Persona registrada | Recorded person | Pessoa registrada |
| person_hint | Escribe un nombre o ID | Enter a name or ID | Digite um nome ou ID |
| object_type | Tipo de objeto | Object type | Tipo de objeto |
| object_id | ID o clave del objeto | Object ID or key | ID ou chave do objeto |
| apply | Aplicar filtros | Apply filters | Aplicar filtros |
| clear_all | Limpiar filtros | Clear filters | Limpar filtros |
| invalid_range | Elige una fecha final igual o posterior a la inicial. | Choose an end date on or after the start date. | Escolha uma data final igual ou posterior à inicial. |
| empty_filtered_title | No hay acciones con estos filtros | No actions match these filters | Nenhuma ação corresponde a estes filtros |
| empty_filtered_body | Cambia o limpia los filtros. | Change or clear the filters. | Altere ou limpe os filtros. |
| automatic | Automático | Automatic | Automático |
| affected_staff | Persona de turno | Staff member on shift | Pessoa de plantão |
| invited_by | Invitación enviada por | Invited by | Convite enviado por |
| changes | Ver cambios | View changes | Ver alterações |
| before | Antes | Before | Antes |
| after | Después | After | Depois |
| proposed | Propuesta | Proposed | Proposta |
| missing | No registrado | Not recorded | Não registrado |
| no_value | Sin valor | No value | Sem valor |
| protected | Valor protegido | Protected value | Valor protegido |
| credit | Crédito | Credit | Crédito |
| debit | Débito | Debit | Débito |
| ledger_linked | Movimiento vinculado | Linked movement | Movimento vinculado |
| ledger_unlinked | Sin vínculo con el movimiento | Not linked to a movement | Sem vínculo com o movimento |
| amount_unknown | Monto y sentido no disponibles | Amount and direction unavailable | Valor e sentido indisponíveis |

## Coexistence with TG-146

The local remote-tracking snapshots for #1527 (`5168aa342`) and #1534 (`1152a75b1`) are open work
according to the brief. Neither branch diff includes `audit/page.tsx`. Both touch `admin.service.ts`.
Base the implementation on the integrated A then B contracts. Recheck the final signatures before
editing. If still pending, coordinate integration order with Claude and keep the query and presentation
work audit-local. Do not copy an unmerged hook, fork the table, overwrite parallel service methods or
ship imports missing from the implementation base.

- A owns `apps/admin/src/components/data/{DataTable,FilterBar,DataTablePagination}.tsx`. Use its
  filter children, active count, controlled pagination and page sizes. Keep the action primary, the
  target secondary, and the actor, reason, time and disclosure readable on cards. At the B snapshot
  see `FilterBar.tsx:32–36`, `DataTable.tsx:86–97,336–368,432–433`.
- B's pattern is `apps/admin/src/app/users/page.tsx:40–42,272–276`, `apps/admin/src/hooks/usePanelList.ts:9–34,52–143`,
  `packages/api/src/services/admin.service.ts:449–456` and `packages/api/src/pagination.ts:1–65` at
  `1152a75b1`. Supply stable `getAdminActionsPage` and `getAdminActionsTotal` methods, use `readPage`
  with only `created_at` allowed (default descending, `id` ascending tie breaker), and the separate
  abortable `exactHead` / `exactTotal` query. Use `PANEL_PAGE_SIZES` (20, 50, 100), the extra row for
  Next, and the hook's stale-result and count handling. Never enrich the extra row or the count.
  Keep `getAdminActions` as an array-returning compatibility method sharing the predicates and fixed
  date semantics. Remove the redundant limit when using a range. No second pagination implementation.

## Files and order in one PR

1. Add failing cases to `packages/api/src/services/__tests__/admin.test.ts` and new
   `apps/admin/src/screens/__tests__/panelAudit.screen.test.tsx`. Extend
   `apps/admin/src/lib/__tests__/labels.test.ts`. Capture red evidence before changing production files.
2. In `packages/api/src/services/admin.service.ts` implement the shared audit predicates, exact Havana
   bounds, person suggestions and B-compatible page and total methods. Reuse the TG-145 select.
3. Extend `apps/admin/src/lib/labels.ts` and the three `packages/i18n/src/locales/{es,en,pt}/admin.json`
   files. Add a focused `apps/admin/src/app/audit/auditPresentation.ts` for typed route, attribution
   and safe display rules. Keep the storage type in `packages/types/src/admin.ts` unchanged.
4. Wire `apps/admin/src/app/audit/page.tsx` to the filters and pagination. Add
   `apps/admin/src/app/audit/AuditChanges.tsx` for the accessible comparison and unavailable states.
5. Add a read-only batch method and typed result in `admin.service.ts` for adjustment evidence.
   Load separately for the visible page, keyed by action ID and query identity. Render the result
   with `AuditChanges`. Finish A3/S5, rerun focused regressions and review the final combined diff.

## Tests and acceptance

Use the real page, translations and service with `installFakeSupabase` from
`@tricigo/screen-test/fakeSupabase`. Follow `panelPeople.screen.test.tsx:21–47,64–79` for Next and
panel mocks. Route fake HTTP by method and query, including HEAD, and inspect requests. Return
different fixtures for different predicates, offsets and orders. Scope DOM assertions to the row or
mobile card. Use synthetic identities only. Service cases extend the existing query-chain tests
at `admin.test.ts:1009–1037`, replacing the two assertions that currently require bare UTC dates.

| Case | Required result | Why the regression fails on `origin/master` |
| --- | --- | --- |
| A1 / S1 | On Dec 8, 2026, both page and count request `[2026-12-08T04:00:00.000Z, 2026-12-09T04:00:00.000Z)`. Exclude the preceding instant, include the start and `03:59:59.999Z` on the 9th, exclude the end. Assert the displayed Cuba day. Exercise each endpoint alone, both cleared, reversed dates, year rollover and January 2026 at 05:00Z. Nov 7, 2027 starts at 04:00Z and ends Nov 8 at 05:00Z. | Raw dates at `:671,677` include the previous evening and lose the selected evening. |
| A2 / S2 | Combine person, action, type, exact key and dates. Assert identical filters for rows and total, preserved left embed, name escaping and selected ID for namesakes. Find a match outside page one. Test pending lookup, stale page and role changes, clear, retry, no results, exact full last page, extra row, failed count, stable sort, page size and page reset. | Only dates are passed, sort is inert and Next uses page length. |
| S3 / L1 | Verify every catalog entry and target key in all three dictionaries, including all four 00745 codes. Assert actor name, current role and actor link alongside a different object link. Exercise all six detail paths, the ticket query link, grace-trip user ID, support staff, deleted user, malformed ID, null embed, unknown action and no-link types. Verify Spanish labels and no raw enum leakage. | Vehicle labels are missing and targets are spans. |
| S4 | Distinguish platform config from human config, all four auto actions, staff auto-close, the inviter case and an ordinary null embed. Verify both admin roles, and no audit, suggestion or ledger requests for a pending role, operator or marketing. | No automation or attribution markers and no page-level request gating. |
| S5 | Expand a status change, proposed fare, zero refund, false flag, role change, one-sided and empty snapshots. Check protected config, nested input and deletion fields are absent from rendered HTML. Check an unknown shape and a reason without snapshots. | No comparison UI. |
| A3 / S5 | An `adjust_wallet` row shows the reason and "Sin vínculo con el movimiento", no amount or balance, and makes no ledger request, even when an entry with the same account, instant, actor and reason exists. A paid dispute with `refund_transaction_id`, a gift reversal and an approved recharge each show their linked entries with sign, unit and both balances; a transfer shows two entries. Missing, duplicated or incomplete reads, timeout, retry and late results show the unavailable state without hiding the action. `reference_id` equal to the admin is not a link. No writes. | No linked movement shown, or an inferred one. |

Keep `panelLabels.screen.test.tsx:120–123,213` and `panelPeople.screen.test.tsx:66` as existing
regressions. Ensure their role fixtures allow an audit read. Red tests must exercise observable behavior
on the baseline, with imports from existing modules. For new method assertions use the existing
`adminService` object and first prove missing behavior through the old public request or screen.
A missing import, fixture failure or missing TG-146 dependency is not red evidence. Repeat on the
integrated base before implementation. Record the failing assertion then the passing summary for each
finding. Acceptance requires the above behavior, unchanged role boundaries, green focused tests, types
and locale parity. Check desktop and narrow layouts for readable labels and keyboard operation.

## Risks and open questions

- **Financial attribution.** Does the owner accept a clearly labeled exact ledger match for historical
  adjustments, or require only explicit links? Which historical writer variants and collision rates
  exist in deployed data? The code cannot answer this. Confirm the standard before implementation.
  A read-only PR cannot guarantee complete, authoritative history. Keep unverifiable rows visible.
- **Coverage and privacy.** Existing rows can include unknown actions. Some client writes occur
  separately from their business operation (`Admin:1733–1771`, `Delete:264–274`). This page describes
  recorded events, without asserting a complete history. Never fetch deleted identities to fill gaps.
- **Performance and deployment.** Confirm final TG-146 signatures, deployed grants, indexes, timestamp
  precision, response limits and latency separately. Assess action-only, type-only and combined requests
  before proposing an index. A fake backend verifies the HTTP contract, not actual RLS or query plans.
  No migration number is needed for this plan. Any later database work needs its own approved scope.
- **Rollback.** Revert the panel and API read changes together if attribution or visibility regresses.
  No persisted state, migration or ledger entry changes in this PR.

## Verification commands for the reviewer

Run from the repository root in PowerShell. The first block is read-only evidence for plan review.
The second applies after adding the tests, first against unchanged code for red evidence, then after
implementation. Claude coordinates the required reviews and any broader checks.

```powershell
git log --oneline -- apps/admin/src/app/audit/page.tsx
rg -n -i 'admin_actions|function (public\.)?is_admin\(' supabase/migrations
rg -n 'admin_actions|SYSTEM_USER' packages/api/src/services supabase/functions
rg -n 'admin_adjust:|admin_action|balance_after|idempotency_key' supabase/migrations/00468_anchor_leakage_fixes.sql
rg -n 'havanaLocalToUtcIso|havanaDayRangeUtc|cubaTimeZone' apps/admin/src packages/utils/src/date.ts
rg -n 'AUDIT_ACTION_LABEL|AUDIT_TARGET_LABEL|PersonCell|getAdminActions' apps/admin/src/app/audit packages/api/src/services/admin.service.ts
rg --files apps/admin/src/app | rg '\[id\].page\.tsx'
rg -n 'ticket|getTicket' apps/admin/src/app/support/page.tsx
git diff --name-only origin/master...origin/claude/tg146a-panel-tables
git diff --name-only origin/master...origin/claude/tg146b-server-paging
```

```powershell
Push-Location packages/api
node ../../node_modules/vitest/vitest.mjs run src/services/__tests__/admin.test.ts -t 'getAdminActions|audit|Audit|adjustment|Adjustment'
Pop-Location
Push-Location apps/admin
node ../../node_modules/vitest/vitest.mjs run src/screens/__tests__/panelAudit.screen.test.tsx src/screens/__tests__/panelPeople.screen.test.tsx src/screens/__tests__/panelLabels.screen.test.tsx src/lib/__tests__/labels.test.ts
Pop-Location
node node_modules/typescript/bin/tsc --noEmit -p packages/api
node node_modules/typescript/bin/tsc --noEmit -p apps/admin
node scripts/check-i18n-parity.mjs
node scripts/review-areas.mjs --base origin/master
git diff --check
git status --short
```

## Coordinator decisions (2026-12-15)

1. **Financial attribution: explicit links only.** An adjustment row shows its ledger movement only
   when the stored payload or reference links them. Historical rows without that link stay visible
   with "Sin vínculo con el movimiento"; no inferred match by amount, account or time is shown.
   Section 5, "Explicit link, the only accepted kind", defines the fields that count as a link.
2. **No index and no migration.** Measure action-only and type-only filters after release; any index
   is a separate task.
3. **Access unchanged.** `/audit` stays super_admin and admin only; operator and marketing get nothing
   new. Every audit, suggestion and enrichment request is gated on the panel role and results are
   discarded on a role change.
4. **TG-146.** #1534 (server paging) merges before implementation; build on master after it and reuse
   its list hook and pagination contract.
5. Names and roles come from the current user record and are labeled as current, as the plan says.

## Plan review record

- Round 1 (`tg147-plan`): BLOQUEADO, P1-01: the algorithm still inferred ledger matches against the
  explicit-link decision. Fixed in commit a6fa970cf (section 5, explicit links only).
- Round 2: FIX_NAO_CONFIRMADO, P1-01 incomplete: no per-action check that a linked transaction belongs to
  the event and its accounts, and no negative acceptance. Added above ("Validation per action"). The two
  plan-review rounds are used up; the code review of the implementation PR must confirm this table and
  its negative cases.

