# TG-273 · Evidence: one company per request id

Branch `claude/tg273-corporate-idempotency-sehl8v`, from `19d2aabca` (head of
#1686, TG-134/135). Plan: [2026-12-18-tg273-corporate-request-replay.md](../superpowers/plans/2026-12-18-tg273-corporate-request-replay.md).

| Commit | What |
| --- | --- |
| `0147a1f` | Tests first: the three TG273_REPLAY probes made unconditional, plus double tap, remount recovery, changed payload, storage error, missing keyed RPC, shared web key and a new id after success |
| `0f59731` | Migration 00793 and its rehearsal `supabase/tests/00793/` |
| `fcc72ee` | Service, the three forms, the key store and texts in es, en and pt |

## Decisions (taken before the work, not reopened)

- The key is a random version 4 UUID per logical submission, created and
  stored before the first network call, reused on every retry, timeout,
  reload or remount of the same draft. It is dropped only after the success
  state is shown, so a new request after that gets a new id.
- It is stored under the draft owner's user id
  (`tricigo:corporate-request:<user id>`): AsyncStorage on the rider app,
  one localStorage key shared by `/empresas/registro` and
  `/profile/corporate` on the web. Only `{"id", "status": "pending"}` is
  stored: never a name, a phone or the body. If it cannot be stored and read
  back, the form does not send and says why.
- Receipts never expire in this fix. Recovery is same device and same
  browser only. **Limit:** with local storage cleared, a new submission is a
  new request. Nothing matches it to an old one by company data.
- On mount with a stored id the form asks
  `get_corporate_client_request_receipt` (owner only, returns
  `{account_id, status}` or null). If the id already produced an account,
  the form shows the success state and drops the id.
- Same id with different fields: the server raises `P0001` with DETAIL
  `corporate_request_key_conflict`. The form then looks the id up and shows
  the request already received. It never picks a new id on an error.

## How it works

- `public.corporate_request_receipts` (00793): primary key
  `(owner_id, request_id)`, a sha256 digest of the normalized fields (blank
  strings as NULL, trimmed text, hours, the request JSON with nulls; a NULL
  request is the empty object 00791 stores), and the account id. RLS on, no
  policies, no grants to anon or authenticated, `service_role` only. No
  foreign keys: a receipt whose account is gone raises
  `corporate_request_account_missing` and never registers again.
- `submit_corporate_client_request_keyed`: SECURITY DEFINER, empty
  `search_path`, EXECUTE to authenticated only. Owner from `auth.uid()`,
  checked against `p_expected_user_id` before any lookup. The unique INSERT
  claims the id; the winner calls 00791 unchanged and stores the account id
  in the same transaction. A competing call waits on the unique index and
  then reads the committed receipt in a new statement.
- `corporateService.submitClientRequest` takes `request_id` (a UUID, or a
  validation error without a call) and calls only the keyed function. A
  missing function (PGRST202) or any other error is surfaced and the draft
  stays: there is no fallback to the unkeyed 00791 call.
- The forms keep one in-flight promise, so a double tap sends once.
- 00601 and 00791 are unchanged. Old app builds that call 00791 directly keep
  its old behaviour until they update.

## Red (before the fix, at `0147a1f`)

Rider app, `companyRequestReplay`:

```
✓  screens  companyRequestReplay.screen.test.tsx > retries once after a pre-commit interruption and reports one confirmed account 236ms
✓  screens  companyRequestReplay.screen.test.tsx > does not send an interrupted draft for a different signed-in applicant 148ms
×  screens  companyRequestReplay.screen.test.tsx > keeps one account when the first response is lost after commit 140ms
→ expected [ 'synthetic-company-1', …(1) ] to have a length of 1 but got 2
×  screens  companyRequestReplay.screen.test.tsx > sends one request when Submit is tapped twice 5109ms
→ expected "vi.fn()" to be called 1 times, but got 2 times
×  screens  companyRequestReplay.screen.test.tsx > recovers a committed request on remount instead of offering it again 5146ms
→ expected "vi.fn()" to be called 1 times, but got 0 times
×  screens  companyRequestReplay.screen.test.tsx > shows the received request when the fields changed after a lost response 142ms
→ expected [] to have a length of 1 but got +0
×  screens  companyRequestReplay.screen.test.tsx > does not send when the request id cannot be stored 5115ms
→ screen test: missing translation common:rider:corporate.form_storage_failed in es
×  screens  companyRequestReplay.screen.test.tsx > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 5135ms
→ expected "vi.fn()" to be called 1 times, but got 0 times
×  screens  companyRequestReplay.screen.test.tsx > starts a new request id after a request was confirmed 216ms
→ .toMatch() expects to receive a string, but got undefined
```

Web, `companyRequestReplay`:

```
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > creates one account when the first attempt never committed 177ms
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > keeps one account when the response is lost after commit 82ms
→ expected [ 'synthetic-company-1', …(1) ] to have a length of 1 but got 2
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > recovers a committed request on remount instead of sending it again 5109ms
→ expected [] to have a length of 1 but got +0
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > does not send when the request id cannot be stored 5075ms
→ screen test: missing translation common:web:corporate_request.storage_failed in es
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 5072ms
→ Expected one button named Enviar solicitud, found 0. Screen text: «✅Solicitud enviadaRecibimos tu solicitud para Empresa de prueba. Un administrador la revisará en menos de 24 horas hábiles y
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > creates one account when the first attempt never committed 169ms
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > keeps one account when the response is lost after commit 132ms
→ expected [ 'synthetic-company-1', …(1) ] to have a length of 1 but got 2
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > recovers a committed request on remount instead of sending it again 5100ms
→ expected [] to have a length of 1 but got +0
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > does not send when the request id cannot be stored 5100ms
→ screen test: missing translation common:web:corporate_request.storage_failed in es
×  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 5094ms
→ expected true to be false // Object.is equality
×  screens  companyRequestReplay.screen.test.tsx > shares the pending request between the two web routes 5082ms
→ expected [] to have a length of 1 but got +0
×  screens  companyRequestReplay.screen.test.tsx > shows the sent state on /empresas/registro after recovering a lost response 5089ms
→ expected 'Registra tu empresaLlena este formula…' to contain 'Solicitud enviada'
```

`packages/api` corporate tests: 30 failed, 9 passed (39).

Rehearsal, `supabase/tests/00793/run.sh none`:

```
FAIL A1 a failing details step fails the whole keyed call: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL A3 Carol retries the same request id and gets one account: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist
FAIL A4 Carol has one account: got false
FAIL C1 the first racing session registered an account: got ERR
FAIL C3 the race left exactly one account: got 0
FAIL C4 after the first session rolled back, the second registered: got ERR
FAIL C5 the rolled-back race left exactly one account: got 0
FAIL C6 the surviving receipt points at that account: got 0
FAIL D1 Alice reuses k1 with another name: refused with the stable code: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL D2 Alice reuses k1 with other request details: refused: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL D3 the conflicts created nothing: got false
FAIL D4 a new request id with the same company name is a new request: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist
FAIL D5 ...with its own account: got false
FAIL L1 Alice looks up k1 and gets her account and status: function public.get_corporate_client_request_receipt(unknown) does not exist
FAIL L2 ...exactly {account_id, status}: got NULL
FAIL L3 Dave looks up Alice's k3: nothing: function public.get_corporate_client_request_receipt(unknown) does not exist
FAIL L4 ...the lookup never answers another user's receipt: got NULL
FAIL L5 without a JWT the lookup answers nothing: function public.get_corporate_client_request_receipt(unknown) does not exist
FAIL L6 ...null: got NULL
FAIL M1 a replay whose original account was deleted is refused, not re-registered: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL P1 the keyed function exists, SECURITY DEFINER, empty search_path: got false
FAIL P2 only authenticated can execute the keyed function and the lookup: got false
FAIL P3 the receipts table has RLS, no policies, and no grants to anon or authenticated: got false
FAIL P4 anon calling the keyed function is denied: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL P5 anon calling the lookup is denied: wrong error: function public.get_corporate_client_request_receipt(unknown) does not exist / 
FAIL P6 an authenticated client cannot read receipts directly: wrong error: relation "public.corporate_request_receipts" does not exist / 
FAIL P7 no JWT is refused before anything is written: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL P8 a draft of another user is refused: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL P9 a missing request id is refused: wrong error: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist / 
FAIL R1 Alice submits with k1: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist
FAIL R2 Alice replays k1 with the same fields (lost response): function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist
FAIL R3 the replay returned the original account: got false
FAIL R4 Alice has exactly one account, one admin membership and one corporate wallet: got false
FAIL R5 the account keeps its hours and pending status, and the wallet balance is 0: got NULL
FAIL R6 one receipt points at the account: got NULL
FAIL R7 blank optional fields and an explicit empty request are the same request: function public.submit_corporate_client_request_keyed(unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown, unknown) does not exist
FAIL R8 ...and returned the same account: got false
FAIL X1 Bob sends Alice's k1: his own new request, never her account: function public.submit_corporate_client_request_keyed(uuid, uuid, text, unknown, unknown, unknown, unknown, unknown, jsonb) does not exist
FAIL X2 Bob got an account of his own, not Alice's: got false
FAIL X3 Alice's account is untouched: got false
exit 1
```

## Green (at `fcc72ee`)

Rider app (`companyRequestReplay corporateRequestForm i18nKeys untranslatedText`): 33 passed.

```
✓  screens  companyRequestReplay.screen.test.tsx > retries once after a pre-commit interruption and reports one confirmed account 244ms
✓  screens  companyRequestReplay.screen.test.tsx > does not send an interrupted draft for a different signed-in applicant 151ms
✓  screens  companyRequestReplay.screen.test.tsx > keeps one account when the first response is lost after commit 142ms
✓  screens  companyRequestReplay.screen.test.tsx > sends one request when Submit is tapped twice 84ms
✓  screens  companyRequestReplay.screen.test.tsx > recovers a committed request on remount instead of offering it again 91ms
✓  screens  companyRequestReplay.screen.test.tsx > shows the received request when the fields changed after a lost response 105ms
✓  screens  companyRequestReplay.screen.test.tsx > does not send when the request id cannot be stored 76ms
✓  screens  companyRequestReplay.screen.test.tsx > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 77ms
✓  screens  companyRequestReplay.screen.test.tsx > starts a new request id after a request was confirmed 192ms
```

Web (`companyRequestReplay businessRequestForms i18nKeys`): 50 passed.

```
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > creates one account when the first attempt never committed 172ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > keeps one account when the response is lost after commit 78ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > recovers a committed request on remount instead of sending it again 82ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > does not send when the request id cannot be stored 64ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/empresas/registro' > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 63ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > creates one account when the first attempt never committed 142ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > keeps one account when the response is lost after commit 119ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > recovers a committed request on remount instead of sending it again 121ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > does not send when the request id cannot be stored 77ms
✓  screens  companyRequestReplay.screen.test.tsx > Company request at '/profile/corporate' > keeps the draft and never falls back to the unkeyed function when the keyed one is missing 77ms
✓  screens  companyRequestReplay.screen.test.tsx > shares the pending request between the two web routes 87ms
✓  screens  companyRequestReplay.screen.test.tsx > shows the sent state on /empresas/registro after recovering a lost response 65ms
```

`packages/api` (`corporate.test.ts`, `corporate-request-key.test.ts`): 46 passed.
`packages/screen-test` (`corporateRequest`): 3 passed.

Rehearsal, `supabase/tests/00793/run.sh supabase/migrations/00793_submit_corporate_client_request_keyed.sql`
(Postgres 16.15, migration applied twice):

```
PASS
exit 0
```

The rehearsal checks: privileges (P1 to P10: anon denied on both functions,
no direct read of receipts, no JWT and another owner refused before any
write, missing id refused), replay (R1 to R8: same account, exactly one
account, one admin membership and one corporate wallet with balance 0, blank
and NULL fields are the same request), changed fields (D1 to D5: conflict
code, nothing created, a new id with the same name is a new request),
another user with a known key (X1 to X3: gets an account of their own, never
the original), the lookup (L1 to L6: owner only, nothing for another user or
without JWT), atomicity (A1 to A4: a failing registration leaves no claim),
a receipt whose account is gone (M1) and a race on two connections (C1 to
C6, in `run.sh`): with the first session committing, the second waits and
gets the same account; with the first rolling back, the second registers.
Each ends with one account. The race runs in CI: it only needs the psql
client, two background sessions and `pg_stat_activity`.

Mutation check: removing the primary key and the `ON CONFLICT` claim from a
copy of 00793 makes C2, C3, R3, R4, D1 to D3 and M1 fail (the race ends with
two accounts).

Type checks: `tsc --noEmit` clean in `packages/api`, `apps/client` and
`apps/web`. ESLint with `tools/lint-rules.config.mjs` on the touched files:
0 problems. `pnpm check:migration-grants` and `pnpm check:i18n` pass.

## Review round 1 (Codex blocked B1 to B6, R1, R2)

The design after the review:

- **One id per form draft.** Each form opens `corporateRequests.draft(owner)`
  and keeps it for its whole life. Every send from that form uses the same id,
  even after another tab confirmed the request and dropped the stored pointer
  (B2). The stored record is only a recovery pointer.
- **Pointer under a lock.** Reading and creating the pointer run under
  `navigator.locks` on the web (an in-process lock in the app). A browser
  without it does not send (B1).
- **Corrupt is not empty.** A stored record that cannot be parsed is kept and
  blocks the send with a message (B6).
- **The active screen confirms.** A form that was left drops a late answer
  (B3). `/empresas/registro` drops the pointer after it shows the
  confirmation. The profile screens keep a confirmation card until their status
  read shows that account (B4).
- **Server data only.** Outcomes carry the server's name and status and say
  whether they were accepted, recovered or a conflict. The form is not offered
  before the stored request was looked up (B5). The receipt lookup returns the
  name, and a replay of a decided request answers its status (R1).
- **The race is observed.** The 00793 rehearsal sees session 2 in a Lock wait
  blocked by session 1 (`pg_blocking_pids`) before session 1 ends, and fails
  with `RACE_SEQUENTIAL=1` (R2).

## Open

- Preexisting: `untranslatedText` on the web fails with
  `allowed but not found: "Avatar" in src/app/profile/page.tsx`, the same
  with these changes stashed (it is not from this branch).
- Two web tabs: the claim writes and reads back, so a tab that wrote first
  wins (unit test). Two tabs writing in the same instant can still pick
  different ids; each is then its own request.
- Not done: authorized QA on a device and a browser, the cross-review, and
  the rollout order (00793 first, then the clients; keep 00791 during the
  client rollout).
