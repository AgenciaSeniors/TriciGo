# TG-251 — Retain company application details for administrative review

## Decision and scope

Decision [13096](https://edua56621636.atlassian.net/browse/TG-251?focusedCommentId=13096)
requires seven dedicated application fields, including the responsible person's
name, visible to the reviewing administrator. Suspension reasons remain for
administrative actions. This is an investigation and a proposal for independent
plan review. No production changes, historical extraction, new grants or DDL.

## Diagnostic plan

Exercise the two web forms and the passenger app with synthetic values using
the existing service and fake HTTP. Verify the exact request keys, whether an
entered contact name reaches the RPC and the distinction between a field that
is absent from the UI and one that is silently dropped. Inspect the committed
00791 function and its trigger rehearsal separately. Check the integrated TG-273
interface in a disposable checkout. Identify where
the panel could display the details without broadening access.

## Findings at 0fd088a5

| Boundary | Observation | Consequence |
| --- | --- | --- |
| Passenger profile and web profile | The controlled input held `QA Contact` at submission. Neither request contained `p_request.contact_name`. The company name is a separate parameter. | Pass the responsible person separately from the organization. |
| Web registration | `apps/web/src/app/empresas/registro/page.tsx` has phone and email but no responsible-person input. | Add the same optional input here for parity. Do not require it on existing clients. |
| All three submissions | The real service sent tourism, 1-10 employees, null rides, null payment, false invoice and null comments. `packages/api/src/services/corporate.service.ts:717-764` constructs exactly those six fields. | The six-field loss happens downstream. HTTP success does not demonstrate persistence. |
| Database, source inspection | [00791](../../../supabase/migrations/00791_submit_corporate_client_request.sql) updates hours and places the JSON in `suspended_reason`. The [trigger fixture](../../../supabase/tests/00791/scaffold-update.sql) restores that column for non-admins. [R3](../../../supabase/tests/00791/tests.sql) expects null for the ordinary applicant. Admin submissions can leave request JSON in the reason. | Preserve the trigger. Remove that assignment for all callers in the new version. |
| Panel, synthetic data | The detail page displayed a pending company and its hours for all three supplied roles. Even with synthetic name and note fields supplied on the account object, neither appeared for admin or super admin. Operator saw neither, as desired. | The panel needs dedicated loading and rendering. This observation covers presentation only. |

No real database, account or device was used. No local PostgreSQL 16 installation
or cached image was available. The SQL observations come from repository files.
No production row counts were collected.

## Proposed implementation order

1. **Schema and write.** Once the protected plan is accepted, start a new numbered
   migration from the verified live definition, after checking other migrations.
   Keep 00791, 00793 and existing rehearsals immutable. Create a one-to-one
   `corporate_request_details` table keyed by the new corporate account ID
   (foreign key with delete cascade). Use typed columns and no raw JSON fallback.
   Enable RLS, explicitly revoke direct access for PUBLIC, anon and authenticated,
   and document any required backend grants. Keep details off
   `corporate_accounts`: both `getAccount` and the employee join in
   `getMyAccounts` read all account columns. The existing RPC also returns the
   full account row. None should acquire names or free-form comments.
2. **Atomic write.** Preserve the current
   `submit_corporate_client_request` signature, empty search path, fully qualified
   objects, caller and expected-user checks, grants, response shape, hours,
   ownership check and exact-row assertion. Use only the ID returned by
   `register_corporate_account`. Insert one details row in that transaction,
   never update a pre-existing account by applicant-supplied ID. A failed
   insert must roll back the account, membership, any newly created wallet and
   applicable receipt. An existing wallet must remain unchanged. Keep status,
   balances and commission out of the new data. No second network write.
3. **Read only for review.** Provide a separate, typed, read-only RPC
   keyed by company ID. Check authenticated admin or super admin on the
   server using the current admin predicate. Match pending corporate clients,
   excluding both fleet flags and actual linked fleets per the panel rule.
   Return only the seven fields. Use a fixed empty search path, explicit object
   names and least-privilege execute grants. A missing details row is a
   legitimate legacy case. Never infer it from a rejection reason or display
   raw JSON. Do not backfill previous applications from session or account data.
4. **Client contract.** Extend the existing request type in
   `packages/api/src/services/corporate.service.ts`. Send a trimmed optional
   `contact_name` inside `p_request` from the passenger
   `apps/client/src/components/CorporateRequestForm.tsx`, web profile
   `apps/web/src/app/profile/corporate/CorporateRequestForm.tsx` and web
   registration. Reuse the localized field label, keep labels associated
   with controls and cover es/en/pt. Use the current shared service,
   including its draft-owner checks. Never store the contact in a receipt key,
   analytics, logs, toasts or local persistence.
5. **Panel.** Add a separate service method and a purpose-specific result type.
   Show a read-only block by the contact information on
   `apps/admin/src/app/businesses/[id]/page.tsx`. Request it only for a
   pending non-fleet client after resolving `corporate.clients`. Operators
   can open this route and review fleets but lack that capability. No extra
   fetch on lists, fleet views, marketing or unauthorized roles. Key loading,
   result and errors to the current ID and session. Clear on ID, role or status
   change. Ignore late results. Isolate the read from the current
   `Promise.all` so a failure shows a localized retry in the block and leaves
   the company and existing review actions available. Escape user text and
   wrap long strings. Distinguish unavailable, missing, zero and false.

## Proposed field contract

| JSON and storage field | Validation and display |
| --- | --- |
| `contact_name` | Optional trimmed text. Omit the key for blank input. Proposed ceiling of 200 characters. Never substitute the company name. |
| `sector` | Use existing codes tourism, gastronomy, health, education, tech, logistics and other. Localize on display. |
| `employees_count_range` | Keep 1-10, 11-50, 51-200 and 200+ as categories. |
| `estimated_rides_per_month` | Nullable nonnegative integer. Preserve zero. Validate before parsing to avoid truncating invalid input. |
| `preferred_payment` | Cash, TriciCoin or mixed using the current wire values cash, tricicoin, mixed. No change to billing settings. |
| `requires_invoice` | Boolean. Preserve false separately from missing legacy data. |
| `comments` | Trim blanks to null. Retain the current 1,000 character client limit and validate on the server. |

Validate explicit fields and types before creating the account. Preserve
compatibility with missing keys and null requests. Keep the 8,000-character
serialized object cap. Retest the bound in `packages/utils/src/corporatePolicy.ts`
with escaped control characters, quotes and multibyte names. At six characters
per escaped unit, 1,000 comment units and 200 name units use 7,200. Recheck the
fixed overhead and enforce the total on the server. The proposed name limit
and parity input are implementation recommendations for technical review.

## Replay after TG-273

[Server #1728](https://github.com/AgenciaSeniors/TriciGo/pull/1728)
(`ba64e21d`) and [forms #1856](https://github.com/AgenciaSeniors/TriciGo/pull/1856)
(`c6818227`) are integrated on `f60c0ff7`. The changed-name tests exercise
the **company** name, a separate RPC parameter. They can pass while edits
to the **responsible person** silently disappear.

On that base, the two profile forms omit the contact when calling
`draft.submit`. The service still builds a six-key `p_request`.
The keyed RPC in 00793 compares the entire request object as part of
the submission, then calls 00791 only for a new claim. A lost reply keeps
the same request ID in the open form. Editing only the contact from
`QA A` to `QA B` produces two identical HTTP bodies. The app reports
`accepted` and the web shows a pending result without the changed-data
notice. One account exists. Neither name reached the service.

### Synthetic retry matrix

Both profile fixtures yielded the same results. Each row starts with a
fresh form. Interruption before commit means no receipt exists yet.

| Interruption | Edit in the same form | Observed on both profiles | Required after TG-251 |
| --- | --- | --- | --- |
| After commit | Contact only | Same payload, no warning | Preserve A and report the conflict. Do not present B as saved. |
| After commit | Company only | Conflict and one account | Preserve that behavior. |
| After commit | None | One account and no conflict | Return the original receipt without a second write. |
| Before commit | Contact only | One account, neither name sent | Save B on the first successful claim without a conflict. |

These are fake HTTP observations. The fixture compares serialized request
bodies. Verify normalization and atomicity separately in PostgreSQL.

### Implementation constraints

- Pass a trimmed optional contact through the existing draft and service.
  Omit the key entirely for a blank name. A null key would change the
  six-key payload on an outstanding legacy request.
- Write the details in the inner transaction so a failed insert rolls back
  the receipt too. Never fall back to an unkeyed submission.
- Keep the receipt lookup limited to the account ID, name and status.
  Recovering the company does not establish which contact was saved.
  Never copy the current form's contact into an existing receipt or
  backfill legacy rows on replay. Verify the original details through
  the dedicated review read with an authorized reviewer fixture.
- Rehearse concurrent identical submissions, a changed contact under
  the same key, a trimmed equivalent value, switching applicants mid-flight
  and a lost response on each side of commit.

## Acceptance and release gates

- Access, money and schema require independent plan review before coding.
  The opposite-model runner was unavailable. Review the final code separately.
  Use the actual migration number and deployed function definitions, including
  the final TG-273 state. Rehearse in isolated PostgreSQL 16 using the repository
  harness. The new tests must fail without the migration and pass after applying
  it twice. Verify ownership mismatch, null identity, ordinary and admin
  applicants, failed detail insert and atomic rollback, and unchanged hours.
- Test grants and RLS with independent test roles. Anonymous callers, applicants,
  unrelated users, company employees, operators and marketing cannot directly
  read or modify application details. Authorized reviewers see only the intended
  pending client. Submitting a name must not alter who owns a company or the
  reason attached to an administrative action. Test rejection and suspension
  independently. Confirm the account deletion and anonymization paths clear
  personal details according to the existing retention policy before release.
- Test omitted, empty and populated fields on the three forms and the panel,
  with names containing accents, zero rides, false invoice, long comments,
  retries, navigation to another company and role changes. Verify narrow
  screens on physical devices in addition to automated tests.
- Database first. Verify the new contract in a controlled environment before
  releasing forms: the old server can accept a payload without retaining it.
  Never silently fall back to the former reason field. On rollback, withdraw
  the new UI first, leave stored details intact and keep compatible write
  behavior until a reviewed database recovery is available.

## Historical checks before TG-273

Run from the root of a disposable, dependency-installed checkout of
`0fd088a5` with network access disabled. The five unmodified suites passed
123 tests (32 web, 14 passenger, 29 API and 48 utilities). Locale parity passed.
The shell snippet below writes temporary test copies only. It uses the
repository fixtures and supplied roles without a browser session. Discard the
temporary checkout after running it.

```sh
(cd apps/web && ../../node_modules/.bin/vitest run --maxWorkers=1 businessRequestForms.screen)
(cd apps/client && ../../node_modules/.bin/vitest run --maxWorkers=1 corporateRequestForm.screen)
(cd packages/api && ../../node_modules/.bin/vitest run --maxWorkers=1 corporate.test.ts)
(cd packages/utils && ../../node_modules/.bin/vitest run --maxWorkers=1 corporatePolicy.test.ts adminPanelAccess.test.ts)
node scripts/check-i18n-parity.mjs
git grep -n 'suspended_reason' -- supabase/migrations/00791* supabase/tests/00791
python3 - <<'PY'
from pathlib import Path
for app, suite in [('client', 'corporateRequestForm'), ('web', 'businessRequestForms')]:
    folder = Path('apps', app, 'src/screens/__tests__')
    text = (folder / (suite + '.screen.test.tsx')).read_text()
    target = folder / 'tg251.screen.test.tsx'
    if app == 'client':
        marker = "  it('sends once, with the account"
        prepare = """
    await openFilledForm();
    const input = getField('Nombre del responsable');
    const calls = rpcCalls;
"""
    else:
        marker = "  it('a normal request is one server call"
        prepare = """
    const phone = await openFilledForm(form);
    await typeInto(phone, '5 123 4567');
    const label = [...document.querySelectorAll('label')]
      .find(node => node.textContent === 'Nombre del responsable');
    const input = label?.nextElementSibling as HTMLInputElement | undefined;
    expect(Boolean(input)).toBe(form.title === '/profile/corporate');
    const calls = registerCalls;
"""
    assert text.count(marker) == 1
    probe = """
  it('TG251 transports the typed contact and the other fields', async () => {
""" + prepare + """
    if (input) {
      await typeInto(input, 'QA Contact');
      expect(input.value).toBe('QA Contact');
    }
    await press(getButton(SEND));
    await waitFor(() => expect(calls()).toHaveLength(1));
    const body = calls()[0]!.body as { p_request: Record<string, unknown> };
    expect(body.p_request).toMatchObject({
      sector: 'tourism', employees_count_range: '1-10', estimated_rides_per_month: null,
      preferred_payment: null, requires_invoice: false, comments: null,
    });
    if (input) expect(body.p_request.contact_name).toBe('QA Contact');
  });
"""
    target.write_text(text.replace(marker, probe + marker))
PY
cat > apps/admin/src/screens/__tests__/tg251.screen.test.tsx <<'TSX'
import { expect, it, vi } from 'vitest';
import { renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import Business from '@/app/businesses/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const actor = vi.hoisted(() => ({ role: 'admin' }));
vi.mock('next/link', () => ({ default: ({ children }: { children: React.ReactNode }) => <span>{children}</span> }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'qa' }), useRouter: () => ({}) }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: actor.role, loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'qa-reviewer' }) }));
vi.mock('@tricigo/api', () => ({
  corporateService: {
    getAccount: async () => ({
      id: 'qa', name: 'QA Company', status: 'pending', created_at: '2026-01-01T12:00:00Z',
      allowed_service_types: [], allowed_hours_start: '08:00', allowed_hours_end: '18:00',
      contact_name: 'QA Contact', comments: 'QA Note',
    }),
    getEmployees: async () => [], getCorporateRides: async () => [],
  },
  fleetService: { getAccountIdsWithFleet: async () => new Set() },
  walletService: { getCorporateBalance: async () => ({ available: 0, held: 0 }) },
}));

it.each(['admin', 'super_admin', 'operator'])('TG251 review display for %s', async (role) => {
  actor.role = role;
  await renderScreen(() => <AdminToastProvider><Business /></AdminToastProvider>);
  await waitFor(() => expect(screenText()).toContain('QA Company'));
  expect(screenText()).toContain('08:00 - 18:00');
  expect.soft(screenText().includes('QA Contact')).toBe(role !== 'operator');
  expect.soft(screenText().includes('QA Note')).toBe(role !== 'operator');
});
TSX
for app in client web admin
do
  (cd "apps/$app" && ../../node_modules/.bin/vitest run --maxWorkers=1 tg251.screen -t TG251)
done
```

Expected on the diagnostic baseline: four failures and two controls passing.
The app and web profile both returned undefined for the contact. Registration
passed the no-input control. Both admin roles missed the supplied name and note.
The operator control passed. For the implementation suite, replace the legacy
no-input expectation with a filled contact field and supply the panel fixture
through the reviewed dedicated read. Do not put contact data on the account
type to satisfy a diagnostic probe.

## Contact-only regression probes at f60c0ff7

Run in a fresh, disposable checkout of `f60c0ff7` with dependencies installed
and unmocked network access disabled. The commands copy the existing screen
fixtures, then run only the added probes. Each fixture simulates a committed
request whose first reply is lost. Both checks should fail on this baseline.
The existing company-name controls should still pass.

```sh
for app in client web; do
  tests="apps/$app/src/screens/__tests__"
  cp "$tests/companyRequestReplay.screen.test.tsx" "$tests/contactReplay.screen.test.tsx"
done
cat >> apps/client/src/screens/__tests__/contactReplay.screen.test.tsx <<'TSX'

it('TG251 warns when only the contact changed', async () => {
  const server = await open('after');
  const field = getField('Nombre del responsable');
  await typeInto(field, 'QA A');
  expect(field.value).toBe('QA A');
  await press(send());
  await waitFor(() => expect(vi.mocked(Alert.alert)).toHaveBeenCalledTimes(1));
  await typeInto(field, 'QA B');
  expect(field.value).toBe('QA B');
  await press(send());
  await waitFor(() => expect(server.submitted).toHaveBeenCalledTimes(1));
  expect(server.committed).toHaveLength(1);
  expect(server.requestKeys()).toEqual([server.requestKeys()[0], server.requestKeys()[0]]);
  expect(server.submitted.mock.calls[0][0].kind).toBe('conflict');
});
TSX
cat >> apps/web/src/screens/__tests__/contactReplay.screen.test.tsx <<'TSX'

it('TG251 warns when only the contact changed', async () => {
  const server = await companyRequestServer('after');
  await renderScreen(Corporate);
  await waitFor(() => getField('Ej: Hotel Palmares S.A.'));
  const label = Array.from(document.querySelectorAll('label'))
    .find(node => node.textContent === 'Nombre del responsable');
  const field = label!.nextElementSibling as HTMLInputElement;
  await typeInto(field, 'QA A');
  expect(field.value).toBe('QA A');
  await fillAndSend('Ej: Hotel Palmares S.A.');
  await waitFor(() => expect(server.submissions()).toHaveLength(1));
  await waitFor(() => expect(isDisabled(send())).toBe(false));
  await typeInto(field, 'QA B');
  expect(field.value).toBe('QA B');
  await press(send());
  await waitFor(() => expect(screenText()).toContain(tr('web:corporate_request.result_title_pending')));
  expect(server.committed).toHaveLength(1);
  expect(server.requestKeys()).toEqual([server.requestKeys()[0], server.requestKeys()[0]]);
  expect(screenText()).toContain(tr('web:corporate_request.result_conflict_note'));
});
TSX
for app in client web; do
  (cd "apps/$app" && ../../node_modules/.bin/vitest run --maxWorkers=1 contactReplay.screen -t TG251)
done
```

The two failures are the app's accepted outcome and the absent web conflict
notice. After implementation, require both checks to pass and assert that
each outgoing request includes its respective contact. A changed contact
must never create a second account.
