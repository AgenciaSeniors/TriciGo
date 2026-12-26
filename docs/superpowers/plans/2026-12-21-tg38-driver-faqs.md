# TG-38 · Driver Help, first delivery

## Problem and acceptance

At `757db753`, [Driver Help](../../../apps/driver/app/profile/help.tsx)
reads three fixed keys from `common.profile`. The first tells the driver to
request a ride and wait for a driver to pick them up. Spanish, English
and Portuguese all have this mismatch. Passenger Help also uses these keys.
Keep those keys unchanged and give Driver Help its own source.

Deliver editable, translated driver questions in Help. The application must
work before the database upgrade, refresh after an edit, remove withdrawn
answers and keep contact and ticket controls usable on every failure path.
The separate model comparison, tools, conversations, assistant dashboard,
paid calls, email bot and passenger assistant remain outside this delivery.

## Content and audience

Use the twelve topics in [the synthetic inventory](../../../scripts/qa/driver-assistant-cases.mjs)
to check coverage. The inventory is test input. Prepare the actual copy from
the approved driver guides, with current product owners checking gaps against
TG-32 comments 10013 and 10018, then applying D30 in comment 13330. Do not
import conversations or publish the dated support draft directly.

| Topics | Starting point in docs/help/conductor | Reject before publication |
| --- | --- | --- |
| Approval, documents | cuenta/registro, cuenta/documentos | Approval guarantees, unverified hours, deadlines or personal review notes |
| Credits, top-up | cuenta/invitar, saldo/recargar, saldo/billetera | Fixed promotion claims, fuel offers, new commissions or recharge limits |
| Dispatch, offers | viajes/conectarse | Promised trips or sending trip details to a group |
| Payment, pricing | viajes/ganancias, ayuda/reclamos | A future fare presented as final, an account-specific debt or a promised refund |
| Coverage, vehicles | cuenta/vehiculos and verified Operations data | Invented expansion dates or a vehicle unsupported in the selected area |
| Deliveries, notifications | viajes/envios, cuenta/avisos | Exposing a recipient or claiming a notification was delivered |

Use a neutral direct question and plain-text answer per language. Keep
unsupported topics unpublished until verified. Include an explicit route to
human support for missing money, complaints and safety questions. A private
account lookup is never part of an FAQ answer. Eduardo reviews sample
coverage and privacy separately under D29.

## Implementation sequence after plan approval

1. **Storage and access.** Allocate a fresh migration number after checking
   current branches and open PRs. Add `public.support_faqs` with a stable
   topic key, audience, locale, question, alternate phrasings, answer, sort
   order, active flag, revision, update time and editor. Constrain the first
   release to driver content and es/en/pt. Enforce a unique key per
   audience, topic and locale. Validate nonempty plain text and bounded
   alternate strings on the server. Seed reviewed topics inactive, insert
   only missing originals on a repeat run, and never overwrite an edit.
   RLS is mandatory. Deny direct table access to anon and authenticated.
   Use narrowly granted RPCs with fixed search paths, explicit caller checks
   and revoked public execution. Resolve actor and driver identity from the
   authenticated session. Follow the existing pending-driver eligibility
   rules for Help, independent of active vehicle or trip. The driver read
   returns ordered active questions and answers for one locale and a stable
   key. It excludes draft text, author, alternate forms and other audiences.
2. **Publication.** Propose admin and super_admin as editors under
   `/content/driver-faqs`. The existing route policy admits operator and
   marketing to descendants of `/support`. Permission to read assistant
   conversations does not confer authority to change answers. Mirror the
   capability in `packages/utils/src/adminPanelAccess.ts`, panel navigation,
   `usePanelCan` and the server RPC. A pending edit must not leak before
   publication. Require complete translations of a topic for activation,
   publish or withdraw the three locales together and reject stale revisions
   without overwriting a second editor. Set the actor and timestamp on the
   server. Preserve the existing legal content editor in
   `apps/admin/src/app/content/page.tsx` and the unrelated support inbox.
3. **Reader.** Add a typed API reader in `packages/api/src/services`. Keep
   requests for the help catalog separate from the ticket list. Update
   `apps/driver/app/profile/help.tsx` to use stable topic IDs for accordion
   state. Reload on focus, account and language changes. Ignore late
   responses after a newer request, sign-out or unmount. Collapse a
   withdrawn topic. Distinguish an authoritative empty list from a network
   failure. On a missing migration, offline startup or error, provide a
   translated explanation, retry and contact choices. Never resurface
   withdrawn or passenger answers. Preserve the ticket form and the
   keyboard handling under review in #1892. Recheck its head before editing.
4. **Presentation.** Use the migrated driver components, a single safe area,
   theme ink on the actual card surface and an accessible expanded state.
   Remove the light-only card and answer opacity from the FAQ block. Test
   at 360 dp and enlarged text in both themes with the keyboard open.
   Verify the first tap, the last answer and a long translated question.
   Use the current admin content layout and keyboard focus pattern for edits.
   No native dependency or app configuration changes are planned.

## Tests and rollout

- Red first. Render Driver Help in each locale with an isolated backend.
  Fail if it displays the passenger booking prompt. Add delayed-response,
  reordering, withdrawal, empty, missing RPC, retry, offline and sign-out
  cases. Verify the existing contact, ticket and passenger flows independently.
- Rehearse the migration twice in the isolated SQL harness under
  `supabase/tests/<number>/`. The none run must fail. Prove direct access is
  denied, driver projections omit inactive and foreign records, and a
  non-editor cannot publish. Check concurrent edits, unauthorized activation
  and preservation of edited translations on replay. Verify grants and
  access checks against actual RPC results for all four panel roles.
- Exercise all locales, role-specific controls and stale-edit recovery
  through the real panel and driver screen harnesses. Retain synthetic
  before/after captures. Repeat on Android and iOS before acceptance.
- Run migration grants, locale parity, types, lint and relevant suites.
  Release order after separate authorization is database, panel, approved
  translations, then the driver build. A rollback can withdraw a topic
  or hide the reader while retaining direct human contact and ticket creation.

## Verification commands for the reviewer

From the repository root with workspace dependencies and Node 22 or newer:

```sh
node --test scripts/qa/driver-assistant-navigation.test.mjs
(cd packages/api && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 support.test)
(cd packages/utils && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 adminPanelAccess)
(cd apps/admin && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 supportRoles.screen)
(cd apps/driver && ../../node_modules/.bin/vitest run --no-cache --maxWorkers=1 supportTickets.screen)
node --input-type=module <<'NODE'
import { readFileSync } from 'node:fs'
for (const lang of ['es', 'en', 'pt']) {
  const { profile } = JSON.parse(readFileSync('packages/i18n/src/locales/' + lang + '/common.json'))
  console.log(lang, profile.faq_q1, profile.faq_a1)
}
NODE
```

Baseline results were 4, 20, 38, 29 and 6 passing checks respectively.
They exercise existing behavior only. The new acceptance cases remain pending.

## Plan review

Pending independent plan review covering access, schema, money and dispatch.
The route imports driver and support services. This delivery does not change
ledger, trip or payment behavior. No migration number is reserved and no
approval, database change, provider call or publication is implied.
