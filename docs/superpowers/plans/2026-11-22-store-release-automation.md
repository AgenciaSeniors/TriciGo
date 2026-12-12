# Store release automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One manual GitHub workflow that builds both apps on EAS and publishes them to Google Play and the App Store, as a draft or sent to review, with the store keys behind Eduardo's approval.

**Architecture:** `.github/workflows/store-release.yml` has four jobs: preflight (no secrets), build (EAS, reuses finished builds of the same commit), publish (environment `stores`, held for approval) and summary. The store calls live in dependency-free Node scripts under `scripts/release/`: pure decision functions with `node --test` tests, plus thin clients for App Store Connect and the Play Developer API.

**Tech Stack:** GitHub Actions, eas-cli 24.7.0, Node 22 (`fetch`, `node:crypto`, `node:test`), App Store Connect API v1, Google Play Developer API v3.

**Spec:** `docs/superpowers/specs/2026-11-22-store-release-automation-design.md`.

## Plan review

Work id `store-release-plan` (Codex reviewed, `cross-plan-tricigo`).

- **Round 1: `BLOQUEADO`.** Three blockers and one reservation, all fixed in this plan:
  - CR-01: a `DEVELOPER_REJECTED` version reached a new review submission. Now only
    `PREPARE_FOR_SUBMISSION` is sent (Task 5 `reviewBlockers`, tests in Tasks 5 and 6).
  - CR-02: the CI job runs Node 20, which does not expand a quoted glob in `node --test`
    (reproduced: `Could not find '...\**\*.test.mjs'`). Task 1 adds `run-tests.mjs`.
  - CR-03: the App Store build fake was not in the `fakeFetch` format and broke 9 of the tests.
  - CR-04 (reservation): a staged or halted rollout of another version code would have been
    dropped from the track. `planPlay` now stops (Task 7).
  - Found while checking a "to verify outside" item: eas-cli 24.7.0 takes the App Store key for
    `submit` only from `eas.json` or EAS, not from `EXPO_ASC_*`. Task 8 writes it into the
    runner's `eas.json`.
- **Round 2: `FIX_CONFIRMADO`** for CR-01, CR-02 and CR-03; the 57 planned tests passed in the
  reviewer's run. Left to check after implementing, by the author:
  `npx -y node@20 scripts/release/run-tests.mjs` (Task 1 Step 8 and Task 9 Step 5).

---

## File map

| File | Responsibility |
|---|---|
| `scripts/release/release-notes.mjs` | Normalize and validate `release-notes.txt`; CLI for CI |
| `scripts/release/preflight.mjs` | Allowed refs, same version in both apps, which legs run; writes `GITHUB_OUTPUT` |
| `scripts/release/lib/http.mjs` | `request()`: JSON, retries only idempotent calls on 429/5xx/network errors |
| `scripts/release/lib/jwt.mjs` | ES256 token for Apple, RS256 assertion for Google |
| `scripts/release/lib/eas.mjs` | Pick the reusable EAS build of a commit; CLI used by the workflow |
| `scripts/release/lib/app-store-decide.mjs` | Pure App Store decisions: version action, age rating gaps, review blockers |
| `scripts/release/app-store.mjs` | App Store Connect client and flow; CLI `has-build` and `publish` |
| `scripts/release/google-play.mjs` | Play plan (pure) and flow; CLI |
| `scripts/release/test/*.test.mjs` | Tests, no network |
| `scripts/release/test/fake-fetch.mjs` | Router-based fake `fetch` for the flow tests |
| `apps/client/store-metadata/es/release-notes.txt` | Passenger release notes |
| `apps/driver/store-metadata/es/release-notes.txt` | Driver release notes |
| `.github/workflows/store-release.yml` | The workflow |
| `.github/workflows/ci.yml` | Runs `pnpm test:release` and the notes check |
| `package.json` | `test:release`, `check:release-notes` |
| `docs/review/areas.json` | `scripts/release/` joins the `access` area |
| `docs/runbooks/store-release.md` | One-time setup and how to run it |
| `CLAUDE.md` | "Publicar una versión en las tiendas" points to the workflow |

The voseo guard (`packages/utils/src/__tests__/copyTuteo.test.ts`, lines 331-334) already reads every `.md`/`.txt` under `apps/{client,driver}/store-metadata/es`, so the release notes are covered without touching it.

All commands run from the worktree root. Test command for everything in this plan: `pnpm test:release` (after Task 1 adds it), which is `node scripts/release/run-tests.mjs`.

Also created: `scripts/release/run-tests.mjs`, the test runner (Task 1), because the CI job runs Node 20.

---

### Task 0: Align the spec with two decisions taken while planning

**Files:**
- Modify: `docs/superpowers/specs/2026-11-22-store-release-automation-design.md`

- [ ] **Step 1: Retries never repeat a POST.** A retried POST can create a second review submission (the 2026-09-09 trap) or upload twice. In "Errors and reruns", replace the line

```
- HTTP 429 and 5xx are retried with backoff (at most 4 tries). A 4xx is never retried and its
  body goes into the error.
```

with

```
- GET, PUT, PATCH and DELETE are retried on 429, 5xx and network errors, with backoff (at most 4
  tries). A POST is never retried unless the call is marked safe (the Google token exchange and
  opening a Play edit). A 4xx is never retried and its body goes into the error.
```

- [ ] **Step 2: A failed build stops every publish.** In "Job 3, publish", replace

```
**Job 3, publish** (`environment: stores`). One leg per app and platform, `fail-fast: false`, so
a failure in iOS does not stop Android.
```

with

```
**Job 3, publish** (`environment: stores`). It starts only when every build leg succeeded, so the
four binaries always come from the same commit. Then one leg per app and platform,
`fail-fast: false`, so a failure while publishing iOS does not stop Android.
```

- [ ] **Step 3: How `eas submit` gets the App Store key.** Read in eas-cli 24.7.0
(`build/submit/ios/IosSubmitCommand.js`, `resolveAscApiKeySource`): it takes `ascApiKeyPath`,
`ascApiKeyIssuerId` and `ascApiKeyId` from the submit profile in `eas.json`, or else the key
stored in EAS. The `EXPO_ASC_*` variables are read only for build credentials and TestFlight
setup. In "App Store", step 1, replace

```
   `--no-auto-testflight-setup` (no TestFlight group is created as a side effect), with the
   key passed through `EXPO_ASC_API_KEY_PATH`, `EXPO_ASC_KEY_ID` and `EXPO_ASC_ISSUER_ID` and
   written to a temporary file that the job deletes. Apple has no REST API to upload a binary.
```

with

```
   `--no-auto-testflight-setup` (no TestFlight group is created as a side effect). The key is
   written to a temporary file that the job deletes, and the runner's copy of `eas.json` gets
   `ascApiKeyPath`, `ascApiKeyId` and `ascApiKeyIssuerId` in `submit.production.ios` (eas-cli
   24.7.0 reads the key only from there or from EAS). Nothing of it is committed. Apple has no
   REST API to upload a binary.
```

- [ ] **Step 4: Play never replaces a staged rollout.** In "Google Play", after step 1, add:

```
   If the production track has any release `inProgress` or `halted`, of this version code or
   another, the run stops: replacing the track would drop that rollout. It is handled in Play
   Console.
```

- [ ] **Step 5: Commit**

```bash
git add docs/superpowers/specs/2026-11-22-store-release-automation-design.md
git commit -m "docs(release): retries, failed builds, the eas submit key and staged rollouts"
```

---

### Task 1: Release notes files and their check

**Files:**
- Create: `apps/client/store-metadata/es/release-notes.txt`
- Create: `apps/driver/store-metadata/es/release-notes.txt`
- Create: `scripts/release/release-notes.mjs`
- Test: `scripts/release/test/release-notes.test.mjs`
- Modify: `package.json` (scripts)

- [ ] **Step 1: Write the failing test**

`scripts/release/test/release-notes.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotes, normalizeNotes, notesPath, PLAY_NOTES_MAX } from '../release-notes.mjs';

test('normalizeNotes drops the BOM, unifies line endings and trims', () => {
  assert.equal(normalizeNotes('\uFEFF  Hola\r\n• uno\r• dos\n\n'), 'Hola\n• uno\n• dos');
});

test('checkNotes accepts a text at the Play limit', () => {
  const r = checkNotes('a'.repeat(PLAY_NOTES_MAX));
  assert.deepEqual(r.problems, []);
  assert.equal(r.length, 500);
});

test('checkNotes counts characters, not UTF-16 units or bytes', () => {
  assert.equal(checkNotes('•é😀').length, 3);
});

test('checkNotes rejects a text over 500 characters', () => {
  const r = checkNotes('a'.repeat(501));
  assert.match(r.problems.join(' '), /501 characters/);
});

test('checkNotes counts CRLF as one character', () => {
  const text = `${'a'.repeat(249)}\r\n${'b'.repeat(250)}`;
  assert.deepEqual(checkNotes(text).problems, []);
});

test('checkNotes rejects an empty or blank file', () => {
  assert.deepEqual(checkNotes(' \n\r\n').problems, ['empty']);
});

test('notesPath points at the es store metadata of each app', () => {
  assert.equal(notesPath('client'), 'apps/client/store-metadata/es/release-notes.txt');
  assert.equal(notesPath('driver'), 'apps/driver/store-metadata/es/release-notes.txt');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/release/test/release-notes.test.mjs`
Expected: FAIL with `Cannot find module '.../scripts/release/release-notes.mjs'`.

- [ ] **Step 3: Write the implementation**

`scripts/release/release-notes.mjs`:

```js
// Release notes for the stores: one text per app, used as es-419 in Google Play
// and es-ES in the App Store. Play allows 500 characters; the App Store more.
//
// CLI: node scripts/release/release-notes.mjs client driver
// Exits 1 and prints every problem when a file is missing, empty or too long.
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const PLAY_NOTES_MAX = 500;
export const APPS = ['client', 'driver'];

export function notesPath(app) {
  return `apps/${app}/store-metadata/es/release-notes.txt`;
}

export function normalizeNotes(raw) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

export function checkNotes(raw) {
  const text = normalizeNotes(raw);
  const length = [...text].length;
  const problems = [];
  if (!text) problems.push('empty');
  if (length > PLAY_NOTES_MAX) {
    problems.push(`${length} characters; Google Play allows ${PLAY_NOTES_MAX}`);
  }
  return { text, length, problems };
}

export function readNotes(app, root = '.') {
  const path = `${root}/${notesPath(app)}`;
  if (!existsSync(path)) return { text: '', length: 0, problems: [`missing file ${notesPath(app)}`] };
  return checkNotes(readFileSync(path, 'utf8'));
}

function main(argv) {
  const apps = argv.length ? argv : APPS;
  let failed = false;
  for (const app of apps) {
    if (!APPS.includes(app)) {
      console.error(`unknown app ${app}`);
      failed = true;
      continue;
    }
    const { length, problems } = readNotes(app);
    if (problems.length) {
      failed = true;
      for (const p of problems) console.error(`${notesPath(app)}: ${p}`);
    } else {
      console.log(`${notesPath(app)}: ok (${length} characters)`);
    }
  }
  process.exit(failed ? 1 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/release/test/release-notes.test.mjs`
Expected: PASS, 7 tests.

- [ ] **Step 5: Add the release notes of 1.8.1**

`apps/client/store-metadata/es/release-notes.txt`:

```
Novedades de TriciGo:
• Ves el precio con descuento mientras buscas conductor y durante el viaje.
• Si cierras la app en pleno viaje, lo encuentras al volver.
• Busca lugares en toda Cuba, también desde el exterior, con direcciones en español.
• Pide ayuda por WhatsApp al equipo de turno: le llegan tu recogida y tu destino.
• Si te registraste con un código, su promoción se aplica sola.
• Mejoras en el chat, las paradas, las notificaciones y la accesibilidad.
```

`apps/driver/store-metadata/es/release-notes.txt`:

```
Novedades de TriciGo Conductor:
• Nuevo botón "Ya terminé el viaje": si la app se quedó en un paso anterior, terminas el viaje al llegar al destino.
• Si te desconectamos por falta de señal, vuelves a quedar en línea cuando regresa.
• Las ofertas de viaje abren la app en más teléfonos.
• La sesión ya no se cierra si la hora del teléfono está mal.
• Dueños de flota: agrega conductores e invítalos por SMS.
• El chat queda por encima del teclado.
```

- [ ] **Step 6: Add a test runner that works on Node 20**

The CI job that will run these tests (`ci.yml`, "Lint, Type Check & Test") uses Node 20, which does
not expand a quoted glob in `node --test` (Node 22 does). The runner lists the files itself, so a
new test file is never forgotten and the command behaves the same on 20, 22 and 24.

`scripts/release/run-tests.mjs`:

```js
// Runs every scripts/release/test/*.test.mjs with node --test, on any Node >= 20.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'test');
const files = readdirSync(dir).filter((f) => f.endsWith('.test.mjs')).sort().map((f) => join(dir, f));
if (!files.length) {
  console.error('no test files in scripts/release/test');
  process.exit(1);
}
console.log(`running ${files.length} test files`);
const r = spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit' });
process.exit(r.status ?? 1);
```

- [ ] **Step 7: Add the package scripts**

In `package.json` `scripts`, after `"test:cross-review"`:

```json
    "test:release": "node scripts/release/run-tests.mjs",
    "check:release-notes": "node scripts/release/release-notes.mjs client driver",
```

- [ ] **Step 8: Run both, also on Node 20**

Run: `pnpm test:release` → `running 1 test files`, PASS.
Run: `npx -y node@20 scripts/release/run-tests.mjs` → the same file count, PASS (this is the Node of
the CI job).
Run: `pnpm check:release-notes` → two `ok` lines (463 and 447 characters).

- [ ] **Step 9: Commit**

```bash
git add scripts/release apps/client/store-metadata/es/release-notes.txt apps/driver/store-metadata/es/release-notes.txt package.json
git commit -m "feat(release): release notes per app and their check"
```

---

### Task 2: HTTP wrapper

**Files:**
- Create: `scripts/release/lib/http.mjs`
- Create: `scripts/release/test/fake-fetch.mjs`
- Test: `scripts/release/test/http.test.mjs`

- [ ] **Step 1: Write the fake fetch used by every flow test**

`scripts/release/test/fake-fetch.mjs`:

```js
// A fetch double that routes "METHOD url-prefix" to handlers and records every call.
// A handler returns { status, json } or { status, text }, or throws to simulate a network error.
export function fakeFetch(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push({ method, url: String(url), body: init.body, headers: init.headers ?? {} });
    const key = Object.keys(routes)
      .filter((k) => {
        const [m, prefix] = k.split(' ');
        return m === method && String(url).startsWith(prefix);
      })
      .sort((a, b) => b.length - a.length)[0];
    if (!key) return response(599, { text: `no route for ${method} ${url}` });
    const handler = routes[key];
    const out = typeof handler === 'function' ? await handler({ url: String(url), init, calls }) : handler;
    return response(out.status ?? 200, out);
  };
  return { fetchImpl, calls };
}

function response(status, { json, text, bytes } = {}) {
  const bodyText = json !== undefined ? JSON.stringify(json) : (text ?? '');
  return {
    status,
    ok: status >= 200 && status < 300,
    text: async () => bodyText,
    // A copy, so the ArrayBuffer is exactly these bytes and not Node's shared Buffer pool.
    arrayBuffer: async () => new Uint8Array(bytes ?? Buffer.from(bodyText)).buffer,
  };
}
```

- [ ] **Step 2: Write the failing test**

`scripts/release/test/http.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { request, HttpError } from '../lib/http.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const noSleep = async () => {};

test('request parses JSON and returns null on an empty body', async () => {
  const { fetchImpl } = fakeFetch({
    'GET https://x/a': { json: { ok: 1 } },
    'DELETE https://x/b': { status: 204, text: '' },
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl }), { ok: 1 });
  assert.equal(await request('https://x/b', { method: 'DELETE', fetchImpl }), null);
});

test('a GET is retried on 503 and succeeds', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'GET https://x/a': () => (++n < 3 ? { status: 503, text: 'busy' } : { json: { ok: 1 } }),
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl, sleep: noSleep }), { ok: 1 });
  assert.equal(calls.length, 3);
});

test('a GET stops after 4 tries', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'GET https://x/a': { status: 429, text: 'slow down' } });
  await assert.rejects(request('https://x/a', { fetchImpl, sleep: noSleep }), (e) => e instanceof HttpError && e.status === 429);
  assert.equal(calls.length, 4);
});

test('a POST is never retried, not even on 503', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'POST https://x/a': { status: 503, text: 'busy' } });
  await assert.rejects(request('https://x/a', { method: 'POST', fetchImpl, sleep: noSleep }), HttpError);
  assert.equal(calls.length, 1);
});

test('a POST marked safe is retried', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'POST https://x/a': () => (++n < 2 ? { status: 500, text: 'oops' } : { json: { id: 'e1' } }),
  });
  assert.deepEqual(await request('https://x/a', { method: 'POST', safeToRetry: true, fetchImpl, sleep: noSleep }), { id: 'e1' });
  assert.equal(calls.length, 2);
});

test('a 4xx is never retried and its body is in the error', async () => {
  const { fetchImpl, calls } = fakeFetch({ 'GET https://x/a': { status: 409, json: { errors: [{ code: 'STATE_ERROR' }] } } });
  await assert.rejects(request('https://x/a', { fetchImpl, sleep: noSleep }), /409.*STATE_ERROR/);
  assert.equal(calls.length, 1);
});

test('a network error on a GET is retried', async () => {
  let n = 0;
  const { fetchImpl, calls } = fakeFetch({
    'GET https://x/a': () => {
      if (++n < 2) throw new TypeError('fetch failed');
      return { json: { ok: 1 } };
    },
  });
  assert.deepEqual(await request('https://x/a', { fetchImpl, sleep: noSleep }), { ok: 1 });
  assert.equal(calls.length, 2);
});
```

- [ ] **Step 3: Run test to verify it fails**

Run: `node --test scripts/release/test/http.test.mjs`
Expected: FAIL, `Cannot find module '.../lib/http.mjs'`.

- [ ] **Step 4: Write the implementation**

`scripts/release/lib/http.mjs`:

```js
// fetch wrapper for the store APIs.
// Retries GET/PUT/PATCH/DELETE on 429, 5xx and network errors (4 tries in total).
// A POST is never retried unless the caller marks it safeToRetry: a retried POST
// can create a second App Store review submission, which cannot be deleted by API.
export class HttpError extends Error {
  constructor(method, url, status, body) {
    super(`${method} ${url} -> ${status}: ${String(body).slice(0, 2000)}`);
    this.name = 'HttpError';
    this.method = method;
    this.url = url;
    this.status = status;
    this.body = body;
  }
}

const MAX_TRIES = 4;
const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function request(
  url,
  { method = 'GET', headers = {}, body, fetchImpl = globalThis.fetch, sleep = defaultSleep, safeToRetry } = {},
) {
  const retryable = safeToRetry ?? method !== 'POST';
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, { method, headers, body });
    } catch (err) {
      if (retryable && attempt < MAX_TRIES) {
        await sleep(1000 * 2 ** (attempt - 1));
        continue;
      }
      throw err;
    }
    if ((res.status === 429 || res.status >= 500) && retryable && attempt < MAX_TRIES) {
      await sleep(1000 * 2 ** (attempt - 1));
      continue;
    }
    const text = await res.text();
    if (!res.ok) throw new HttpError(method, url, res.status, text);
    return text ? JSON.parse(text) : null;
  }
}

export function jsonBody(payload) {
  return { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `node --test scripts/release/test/http.test.mjs`
Expected: PASS, 7 tests.

- [ ] **Step 6: Commit**

```bash
git add scripts/release/lib/http.mjs scripts/release/test/fake-fetch.mjs scripts/release/test/http.test.mjs
git commit -m "feat(release): HTTP wrapper that never retries a POST by default"
```

---

### Task 3: Tokens for Apple and Google

**Files:**
- Create: `scripts/release/lib/jwt.mjs`
- Test: `scripts/release/test/jwt.test.mjs`

- [ ] **Step 1: Write the failing test**

`scripts/release/test/jwt.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, verify } from 'node:crypto';
import { appleToken, googleAssertion } from '../lib/jwt.mjs';

const decode = (part) => JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
const NOW = Date.UTC(2026, 10, 22, 12, 0, 0);

test('appleToken is ES256 with kid, iat 60 s back and a raw r||s signature', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const token = appleToken({ keyId: 'KEY123', issuerId: 'ISS-1', privateKeyPem: pem, now: NOW });
  const [h, c, s] = token.split('.');
  assert.deepEqual(decode(h), { alg: 'ES256', kid: 'KEY123', typ: 'JWT' });
  const claims = decode(c);
  assert.equal(claims.iss, 'ISS-1');
  assert.equal(claims.aud, 'appstoreconnect-v1');
  assert.equal(claims.iat, NOW / 1000 - 60);
  assert.ok(claims.exp - claims.iat <= 20 * 60, 'Apple rejects tokens that live more than 20 minutes');
  const sig = Buffer.from(s, 'base64url');
  assert.equal(sig.length, 64);
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, sig));
});

test('googleAssertion is RS256 with the androidpublisher scope and the token_uri as audience', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = googleAssertion({ clientEmail: 'ci@x.iam.gserviceaccount.com', privateKeyPem: pem, tokenUri: 'https://oauth2.googleapis.com/token', now: NOW });
  const [h, c, s] = jwt.split('.');
  assert.deepEqual(decode(h), { alg: 'RS256', typ: 'JWT' });
  const claims = decode(c);
  assert.equal(claims.iss, 'ci@x.iam.gserviceaccount.com');
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/androidpublisher');
  assert.equal(claims.aud, 'https://oauth2.googleapis.com/token');
  assert.equal(claims.exp - claims.iat, 3600);
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), publicKey, Buffer.from(s, 'base64url')));
});

test('appleToken rejects a key that is not EC', () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  assert.throws(() => appleToken({ keyId: 'K', issuerId: 'I', privateKeyPem: pem, now: NOW }), /EC P-256/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/release/test/jwt.test.mjs`
Expected: FAIL, `Cannot find module '.../lib/jwt.mjs'`.

- [ ] **Step 3: Write the implementation**

`scripts/release/lib/jwt.mjs`:

```js
// Tokens for the store APIs, with node:crypto only.
// Apple: ES256, raw r||s signature (dsaEncoding ieee-p1363), iat 60 s in the past
// (a token "from the future" gets 401) and at most 20 minutes of life.
// Google: RS256 assertion exchanged at the service account's token_uri.
import { createPrivateKey, sign } from 'node:crypto';

const b64url = (value) => Buffer.from(value).toString('base64url');

function signJwt(header, claims, privateKeyPem) {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(claims))}`;
  const key = createPrivateKey(privateKeyPem);
  if (header.alg === 'ES256') {
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1') {
      throw new Error('the App Store Connect key must be an EC P-256 key (.p8)');
    }
    return `${input}.${b64url(sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' }))}`;
  }
  if (header.alg === 'RS256') {
    if (key.asymmetricKeyType !== 'rsa') throw new Error('the Google service account key must be RSA');
    return `${input}.${b64url(sign('sha256', Buffer.from(input), key))}`;
  }
  throw new Error(`unsupported alg ${header.alg}`);
}

export function appleToken({ keyId, issuerId, privateKeyPem, now = Date.now() }) {
  const iat = Math.floor(now / 1000) - 60;
  return signJwt(
    { alg: 'ES256', kid: keyId, typ: 'JWT' },
    { iss: issuerId, iat, exp: iat + 15 * 60, aud: 'appstoreconnect-v1' },
    privateKeyPem,
  );
}

export function googleAssertion({ clientEmail, privateKeyPem, tokenUri, now = Date.now() }) {
  const iat = Math.floor(now / 1000);
  return signJwt(
    { alg: 'RS256', typ: 'JWT' },
    { iss: clientEmail, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: tokenUri, iat, exp: iat + 3600 },
    privateKeyPem,
  );
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/release/test/jwt.test.mjs`
Expected: PASS, 3 tests.

- [ ] **Step 5: Commit**

```bash
git add scripts/release/lib/jwt.mjs scripts/release/test/jwt.test.mjs
git commit -m "feat(release): ES256 token for App Store Connect and RS256 assertion for Google"
```

---

### Task 4: Preflight and EAS build selection

**Files:**
- Create: `scripts/release/preflight.mjs`
- Create: `scripts/release/lib/eas.mjs`
- Test: `scripts/release/test/preflight.test.mjs`
- Test: `scripts/release/test/eas.test.mjs`

- [ ] **Step 1: Write the failing tests**

`scripts/release/test/preflight.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isReleaseRef, selectLegs, commonVersion } from '../preflight.mjs';

test('only master and release/* may publish', () => {
  assert.ok(isReleaseRef('refs/heads/master'));
  assert.ok(isReleaseRef('refs/heads/release/1.8.1'));
  assert.ok(!isReleaseRef('refs/heads/claude/release-1.8.1'));
  assert.ok(!isReleaseRef('refs/pull/1257/merge'));
  assert.ok(!isReleaseRef('refs/tags/release/1.8.1'));
  assert.ok(!isReleaseRef('refs/heads/master-old'));
});

test('selectLegs expands both apps and all platforms', () => {
  assert.deepEqual(selectLegs('both', 'all'), [
    { app: 'client', platform: 'ios' },
    { app: 'client', platform: 'android' },
    { app: 'driver', platform: 'ios' },
    { app: 'driver', platform: 'android' },
  ]);
  assert.deepEqual(selectLegs('driver', 'ios'), [{ app: 'driver', platform: 'ios' }]);
  assert.throws(() => selectLegs('web', 'all'), /app/);
  assert.throws(() => selectLegs('both', 'windows'), /platform/);
});

test('commonVersion requires the same expo.version in every app', () => {
  assert.equal(commonVersion({ client: '1.8.1', driver: '1.8.1' }), '1.8.1');
  assert.throws(() => commonVersion({ client: '1.8.1', driver: '1.8.0' }), /client 1\.8\.1, driver 1\.8\.0/);
  assert.throws(() => commonVersion({ client: '1.8', driver: '1.8' }), /x\.y\.z/);
});
```

`scripts/release/test/eas.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickBuild } from '../lib/eas.mjs';

const build = (over = {}) => ({
  id: 'b1', status: 'FINISHED', platform: 'IOS', buildProfile: 'production', distribution: 'STORE',
  appVersion: '1.8.1', appBuildVersion: '45', gitCommitHash: 'abc',
  artifacts: { applicationArchiveUrl: 'https://expo.dev/artifacts/eas/x.ipa' }, ...over,
});
const want = { platform: 'ios', version: '1.8.1', commit: 'abc' };

test('pickBuild returns the finished production build of this commit and version', () => {
  assert.deepEqual(pickBuild([build()], want), {
    id: 'b1', platform: 'ios', version: '1.8.1', buildNumber: '45', commit: 'abc',
    archiveUrl: 'https://expo.dev/artifacts/eas/x.ipa',
  });
});

test('pickBuild ignores other commits, versions, profiles, platforms and unfinished builds', () => {
  for (const over of [
    { gitCommitHash: 'zzz' }, { appVersion: '1.8.0' }, { buildProfile: 'preview' },
    { platform: 'ANDROID' }, { status: 'ERRORED' }, { artifacts: {} },
  ]) {
    assert.equal(pickBuild([build(over)], want), null, JSON.stringify(over));
  }
});

test('pickBuild takes the newest when two match', () => {
  const picked = pickBuild(
    [build({ id: 'old', createdAt: '2026-11-21T10:00:00Z' }), build({ id: 'new', createdAt: '2026-11-22T10:00:00Z' })],
    want,
  );
  assert.equal(picked.id, 'new');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test scripts/release/test/preflight.test.mjs scripts/release/test/eas.test.mjs`
Expected: FAIL, modules not found.

- [ ] **Step 3: Write `scripts/release/preflight.mjs`**

```js
// Preflight of store-release.yml. Runs without secrets.
// CLI: node scripts/release/preflight.mjs <app> <platform>
// Reads GITHUB_REF, checks the release notes, and writes version= and legs= to GITHUB_OUTPUT.
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { readNotes, notesPath } from './release-notes.mjs';

const APPS = ['client', 'driver'];
const PLATFORMS = ['ios', 'android'];

export function isReleaseRef(ref) {
  return ref === 'refs/heads/master' || /^refs\/heads\/release\/[^/]+$/.test(ref);
}

export function selectLegs(app, platform) {
  const apps = app === 'both' ? APPS : [app];
  const platforms = platform === 'all' ? PLATFORMS : [platform];
  if (!apps.every((a) => APPS.includes(a))) throw new Error(`unknown app ${app}`);
  if (!platforms.every((p) => PLATFORMS.includes(p))) throw new Error(`unknown platform ${platform}`);
  return apps.flatMap((a) => platforms.map((p) => ({ app: a, platform: p })));
}

export function commonVersion(versions) {
  const values = [...new Set(Object.values(versions))];
  if (values.length !== 1) {
    throw new Error(`the apps have different versions: ${Object.entries(versions).map(([a, v]) => `${a} ${v}`).join(', ')}`);
  }
  if (!/^\d+\.\d+\.\d+$/.test(values[0])) throw new Error(`version ${values[0]} is not x.y.z`);
  return values[0];
}

function main([app = 'both', platform = 'all']) {
  const ref = process.env.GITHUB_REF ?? '';
  if (!isReleaseRef(ref)) {
    console.error(`::error::Publishing runs only from master or release/<version>, not ${ref}`);
    process.exit(1);
  }
  const versions = Object.fromEntries(
    APPS.map((a) => [a, JSON.parse(readFileSync(`apps/${a}/app.json`, 'utf8')).expo.version]),
  );
  const version = commonVersion(versions);
  const legs = selectLegs(app, platform);
  let failed = false;
  for (const a of new Set(legs.map((l) => l.app))) {
    const { problems } = readNotes(a);
    for (const p of problems) {
      console.error(`::error file=${notesPath(a)}::${p}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  const out = process.env.GITHUB_OUTPUT;
  if (out) appendFileSync(out, `version=${version}\nlegs=${JSON.stringify(legs)}\n`);
  console.log(`version ${version}; legs ${legs.map((l) => `${l.app}/${l.platform}`).join(', ')}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main(process.argv.slice(2));
  } catch (err) {
    console.error(`::error::${err.message}`);
    process.exit(1);
  }
}
```

- [ ] **Step 4: Write `scripts/release/lib/eas.mjs`**

```js
// Picks the EAS build to publish: finished, production profile, this commit and version.
// CLI: node scripts/release/lib/eas.mjs pick --platform ios --version 1.8.1 --commit <sha> < builds.json
// Prints the build as JSON; exits 3 when there is none (the workflow then builds).
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

export function pickBuild(builds, { platform, version, commit }) {
  const matches = builds
    .filter(
      (b) =>
        b.status === 'FINISHED' &&
        b.buildProfile === 'production' &&
        b.platform === platform.toUpperCase() &&
        b.appVersion === version &&
        b.gitCommitHash === commit &&
        b.artifacts?.applicationArchiveUrl,
    )
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  const b = matches[0];
  if (!b) return null;
  return {
    id: b.id,
    platform,
    version: b.appVersion,
    buildNumber: String(b.appBuildVersion),
    commit: b.gitCommitHash,
    archiveUrl: b.artifacts.applicationArchiveUrl,
  };
}

function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { platform: { type: 'string' }, version: { type: 'string' }, commit: { type: 'string' } },
  });
  if (positionals[0] !== 'pick') throw new Error('usage: eas.mjs pick --platform --version --commit < builds.json');
  const parsed = JSON.parse(readFileSync(0, 'utf8'));
  const builds = Array.isArray(parsed) ? parsed : [parsed];
  const picked = pickBuild(builds, values);
  if (!picked) process.exit(3);
  process.stdout.write(`${JSON.stringify(picked)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2));
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `node --test scripts/release/test/preflight.test.mjs scripts/release/test/eas.test.mjs`
Expected: PASS, 6 tests.

- [ ] **Step 6: Check the preflight CLI on this tree**

Run: `GITHUB_REF=refs/heads/master node scripts/release/preflight.mjs both all`
Expected: `version 1.8.0; legs client/ios, client/android, driver/ios, driver/android`.
Run: `GITHUB_REF=refs/heads/claude/x node scripts/release/preflight.mjs both all; echo rc=$?`
Expected: the `::error::` line and `rc=1`.

- [ ] **Step 7: Commit**

```bash
git add scripts/release/preflight.mjs scripts/release/lib/eas.mjs scripts/release/test/preflight.test.mjs scripts/release/test/eas.test.mjs
git commit -m "feat(release): preflight and the choice of the EAS build to publish"
```

---

### Task 5: App Store decisions (pure)

**Files:**
- Create: `scripts/release/lib/app-store-decide.mjs`
- Test: `scripts/release/test/app-store-decide.test.mjs`

- [ ] **Step 1: Write the failing test**

`scripts/release/test/app-store-decide.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decideVersion, missingAgeRatingFields, reviewBlockers, editableAppInfo } from '../lib/app-store-decide.mjs';

const v = (versionString, state, id = `v-${versionString}`) => ({
  id, type: 'appStoreVersions', attributes: { versionString, appVersionState: state, appStoreState: state },
});

test('no version and nothing in flight: create', () => {
  assert.deepEqual(decideVersion([v('1.8.0', 'READY_FOR_DISTRIBUTION')], '1.8.1'), { action: 'create' });
});

test('an editable version of this string is updated', () => {
  for (const state of ['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED']) {
    const d = decideVersion([v('1.8.0', 'READY_FOR_DISTRIBUTION'), v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'update', state);
    assert.equal(d.version.id, 'v-1.8.1');
  }
});

test('a version waiting for or in review is never touched', () => {
  for (const state of ['READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION']) {
    const d = decideVersion([v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'stop', state);
    assert.match(d.reason, new RegExp(state));
  }
});

test('incident 2026-09-09: a rejected version stops and points to the console', () => {
  for (const state of ['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']) {
    const d = decideVersion([v('1.8.1', state)], '1.8.1');
    assert.equal(d.action, 'stop');
    assert.match(d.reason, /rejected submission/);
  }
});

test('an already released version stops', () => {
  assert.equal(decideVersion([v('1.8.1', 'READY_FOR_DISTRIBUTION')], '1.8.1').action, 'stop');
});

test('another version still in flight stops, whether or not this one exists', () => {
  assert.match(decideVersion([v('1.8.0', 'WAITING_FOR_REVIEW')], '1.8.1').reason, /1\.8\.0 is WAITING_FOR_REVIEW/);
  assert.equal(decideVersion([v('1.8.0', 'PREPARE_FOR_SUBMISSION'), v('1.8.1', 'PREPARE_FOR_SUBMISSION')], '1.8.1').action, 'stop');
});

test('the deprecated appStoreState is read when appVersionState is missing', () => {
  const old = { id: 'x', attributes: { versionString: '1.8.1', appStoreState: 'IN_REVIEW' } };
  assert.equal(decideVersion([old], '1.8.1').action, 'stop');
});

test('an unknown state stops instead of guessing', () => {
  assert.match(decideVersion([v('1.8.1', 'SOMETHING_NEW')], '1.8.1').reason, /unknown state SOMETHING_NEW/);
});

test('the three known optional age rating fields may be null; any other null blocks', () => {
  assert.deepEqual(
    missingAgeRatingFields({ violenceCartoonOrFantasy: 'NONE', kidsAgeBand: null, gracRatingClassificationNumber: null, developerAgeRatingInfoUrl: null }),
    [],
  );
  assert.deepEqual(missingAgeRatingFields({ socialMedia: null, kidsAgeBand: null }), ['socialMedia']);
});

test('editableAppInfo skips the live app info', () => {
  const infos = [
    { id: 'live', attributes: { state: 'READY_FOR_DISTRIBUTION' } },
    { id: 'next', attributes: { state: 'PREPARE_FOR_SUBMISSION' } },
  ];
  assert.equal(editableAppInfo(infos).id, 'next');
  assert.equal(editableAppInfo([infos[0]]), null);
});

const ready = {
  versionState: 'PREPARE_FOR_SUBMISSION', buildState: 'VALID', buildAttached: true, notesSet: true,
  missingAge: [], openSubmissions: [], appInfoFound: true,
};

test('reviewBlockers lists every missing condition, incident 2026-09-09 included', () => {
  assert.deepEqual(reviewBlockers(ready), []);
  const blockers = reviewBlockers({
    ...ready, buildState: 'PROCESSING', buildAttached: false, notesSet: false, missingAge: ['socialMedia'],
    openSubmissions: [{ id: 's1', attributes: { state: 'UNRESOLVED_ISSUES' } }],
  });
  assert.equal(blockers.length, 5);
  assert.match(blockers.join(' | '), /s1 is UNRESOLVED_ISSUES/);
});

test('only a version in PREPARE_FOR_SUBMISSION is sent to review from here', () => {
  const blockers = reviewBlockers({ ...ready, versionState: 'DEVELOPER_REJECTED' });
  assert.equal(blockers.length, 1);
  assert.match(blockers[0], /DEVELOPER_REJECTED/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/release/test/app-store-decide.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

`scripts/release/lib/app-store-decide.mjs`:

```js
// Pure decisions of the App Store flow. Rules from two incidents:
// - 2026-09-09: a review submission created on top of a rejected version stayed empty and
//   could not be deleted by API. Rejected versions are resubmitted from the console.
// - The review submission list once came back empty while two existed, so an open
//   submission is checked by state AND the version itself must be PREPARE_FOR_SUBMISSION.
export const EDITABLE = new Set(['PREPARE_FOR_SUBMISSION', 'DEVELOPER_REJECTED']);
export const REJECTED = new Set(['REJECTED', 'METADATA_REJECTED', 'INVALID_BINARY']);
export const LOCKED = new Set([
  'READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'ACCEPTED', 'PENDING_APPLE_RELEASE',
  'PENDING_DEVELOPER_RELEASE', 'PROCESSING_FOR_DISTRIBUTION', 'WAITING_FOR_EXPORT_COMPLIANCE',
]);
export const DONE = new Set([
  'READY_FOR_DISTRIBUTION', 'READY_FOR_SALE', 'REPLACED_WITH_NEW_VERSION',
  'REMOVED_FROM_SALE', 'DEVELOPER_REMOVED_FROM_SALE',
]);
export const OPEN_SUBMISSION_STATES = [
  'READY_FOR_REVIEW', 'WAITING_FOR_REVIEW', 'IN_REVIEW', 'UNRESOLVED_ISSUES', 'CANCELING', 'COMPLETING',
];
export const OPTIONAL_AGE_FIELDS = new Set(['kidsAgeBand', 'gracRatingClassificationNumber', 'developerAgeRatingInfoUrl']);

export const versionState = (v) => v.attributes.appVersionState ?? v.attributes.appStoreState;

export function decideVersion(versions, target) {
  const same = versions.filter((v) => v.attributes.versionString === target);
  const others = versions.filter((v) => v.attributes.versionString !== target && !DONE.has(versionState(v)));
  if (same.length > 1) return { action: 'stop', reason: `App Store Connect has ${same.length} versions called ${target}` };
  if (others.length) {
    const o = others[0];
    return {
      action: 'stop',
      reason: `version ${o.attributes.versionString} is ${versionState(o)}; finish or remove it in App Store Connect first`,
    };
  }
  if (same.length === 0) return { action: 'create' };
  const version = same[0];
  const state = versionState(version);
  if (EDITABLE.has(state)) return { action: 'update', version };
  if (REJECTED.has(state)) {
    return { action: 'stop', reason: `version ${target} is ${state}; resubmit it from App Store Connect, which reuses the rejected submission` };
  }
  if (LOCKED.has(state)) return { action: 'stop', reason: `version ${target} is already ${state}; nothing was changed` };
  if (DONE.has(state)) return { action: 'stop', reason: `version ${target} is already released (${state})` };
  return { action: 'stop', reason: `version ${target} has an unknown state ${state}; nothing was changed` };
}

export function missingAgeRatingFields(attributes) {
  return Object.entries(attributes)
    .filter(([key, value]) => value === null && !OPTIONAL_AGE_FIELDS.has(key))
    .map(([key]) => key);
}

export function editableAppInfo(appInfos) {
  return (
    appInfos.find((i) => {
      const state = i.attributes.state ?? i.attributes.appStoreState;
      return state !== 'READY_FOR_DISTRIBUTION' && state !== 'REPLACED_WITH_NEW_INFO';
    }) ?? null
  );
}

// A DEVELOPER_REJECTED version is updated (build and notes) but never submitted from here:
// the spec allows a new submission only for a version in PREPARE_FOR_SUBMISSION.
export function reviewBlockers({ versionState: state, buildState, buildAttached, notesSet, missingAge, openSubmissions, appInfoFound }) {
  const blockers = [];
  if (state !== 'PREPARE_FOR_SUBMISSION') {
    blockers.push(`the version is ${state}; only a version in PREPARE_FOR_SUBMISSION is sent to review from here`);
  }
  if (buildState !== 'VALID') blockers.push(`the build is ${buildState}, not VALID`);
  if (!buildAttached) blockers.push('the build is not attached to the version');
  if (!notesSet) blockers.push('the release notes (whatsNew) are not set');
  if (!appInfoFound) blockers.push('no editable app info was found');
  if (missingAge.length) blockers.push(`the age rating has unanswered questions: ${missingAge.join(', ')}`);
  for (const s of openSubmissions) blockers.push(`review submission ${s.id} is ${s.attributes.state}`);
  return blockers;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/release/test/app-store-decide.test.mjs`
Expected: PASS, 12 tests.

- [ ] **Step 5: Commit**

```bash
git add scripts/release/lib/app-store-decide.mjs scripts/release/test/app-store-decide.test.mjs
git commit -m "feat(release): App Store decisions with the rules of the earlier incidents"
```

---

### Task 6: App Store Connect client and flow

**Files:**
- Create: `scripts/release/app-store.mjs`
- Test: `scripts/release/test/app-store.test.mjs`

- [ ] **Step 1: Write the failing test**

`scripts/release/test/app-store.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { createAsc, publishIos, findBuild } from '../app-store.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const API = 'https://api.appstoreconnect.apple.com';
const pem = generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });
const base = { appId: 'APP1', version: '1.8.1', buildNumber: '45', notes: 'Novedades', sleep: async () => {}, log: () => {} };
const asc = (fetchImpl) => createAsc({ keyId: 'K', issuerId: 'I', privateKeyPem: pem, fetchImpl, sleep: async () => {} });

const released = { id: 'v180', attributes: { versionString: '1.8.0', appVersionState: 'READY_FOR_DISTRIBUTION' } };
// fakeFetch serializes only the `json` field, so the build list goes inside it.
const buildRow = (state) => ({ json: { data: [{ id: 'B45', attributes: { processingState: state } }] } });
const routes = (over = {}) => ({
  [`GET ${API}/v1/builds`]: buildRow('VALID'),
  [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released] } },
  [`POST ${API}/v1/appStoreVersions`]: { status: 201, json: { data: { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'PREPARE_FOR_SUBMISSION' } } } },
  [`GET ${API}/v1/appStoreVersions/v181/appStoreVersionLocalizations`]: { json: { data: [{ id: 'L1', attributes: { locale: 'es-ES', whatsNew: null } }] } },
  [`PATCH ${API}/v1/appStoreVersionLocalizations/L1`]: { json: { data: {} } },
  [`GET ${API}/v1/apps/APP1/appInfos`]: { json: { data: [{ id: 'I1', attributes: { state: 'READY_FOR_DISTRIBUTION' } }, { id: 'I2', attributes: { state: 'PREPARE_FOR_SUBMISSION' } }] } },
  [`GET ${API}/v1/appInfos/I2/ageRatingDeclaration`]: { json: { data: { attributes: { socialMedia: false, kidsAgeBand: null } } } },
  [`GET ${API}/v1/reviewSubmissions`]: { json: { data: [] } },
  [`POST ${API}/v1/reviewSubmissions`]: { status: 201, json: { data: { id: 'S1' } } },
  [`POST ${API}/v1/reviewSubmissionItems`]: { status: 201, json: { data: { id: 'SI1' } } },
  [`PATCH ${API}/v1/reviewSubmissions/S1`]: { json: { data: { id: 'S1', attributes: { state: 'WAITING_FOR_REVIEW' } } } },
  ...over,
});
const writes = (calls) => calls.filter((c) => c.method !== 'GET').map((c) => `${c.method} ${c.url.replace(API, '')}`);

test('check mode only reads', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'check' });
  assert.equal(r.outcome, 'checked');
  assert.deepEqual(writes(calls), []);
});

test('draft creates the version with the build and sets the notes, without a submission', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(writes(calls), ['POST /v1/appStoreVersions', 'PATCH /v1/appStoreVersionLocalizations/L1']);
  const created = JSON.parse(calls.find((c) => c.method === 'POST').body);
  assert.equal(created.data.attributes.releaseType, 'AFTER_APPROVAL');
  assert.deepEqual(created.data.relationships.build.data, { type: 'builds', id: 'B45' });
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PATCH').body).data.attributes.whatsNew, 'Novedades');
});

test('review submits in order: submission, item, submitted', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'submitted');
  assert.deepEqual(writes(calls).slice(2), ['POST /v1/reviewSubmissions', 'POST /v1/reviewSubmissionItems', 'PATCH /v1/reviewSubmissions/S1']);
});

test('review with an open submission leaves a draft and creates no submission', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/reviewSubmissions`]: { json: { data: [{ id: 'OLD', attributes: { state: 'UNRESOLVED_ISSUES' } }] } },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'left-draft');
  assert.match(r.reason, /OLD is UNRESOLVED_ISSUES/);
  assert.ok(!writes(calls).includes('POST /v1/reviewSubmissions'));
});

test('the 409 "not ready" on submit is not retried', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`PATCH ${API}/v1/reviewSubmissions/S1`]: { status: 409, json: { errors: [{ detail: 'Version is not ready to be submitted yet, please try again later' }] } },
  }));
  await assert.rejects(publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' }), /do not retry/);
  assert.equal(calls.filter((c) => c.method === 'PATCH' && c.url.endsWith('/S1')).length, 1);
});

test('a failed item leaves a clear message about the empty submission', async () => {
  const { fetchImpl } = fakeFetch(routes({
    [`POST ${API}/v1/reviewSubmissionItems`]: { status: 409, json: { errors: [{ code: 'ITEM_PART_OF_ANOTHER_SUBMISSION' }] } },
  }));
  await assert.rejects(publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' }), /empty review submission S1/);
});

test('an existing editable version gets this build and the notes', async () => {
  const draft = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'PREPARE_FOR_SUBMISSION' } };
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, draft] } },
    [`PATCH ${API}/v1/appStoreVersions/v181/relationships/build`]: { status: 204, text: '' },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(writes(calls), ['PATCH /v1/appStoreVersions/v181/relationships/build', 'PATCH /v1/appStoreVersionLocalizations/L1']);
});

test('a DEVELOPER_REJECTED version gets the build and notes but is never submitted from here', async () => {
  const canceled = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'DEVELOPER_REJECTED' } };
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, canceled] } },
    [`PATCH ${API}/v1/appStoreVersions/v181/relationships/build`]: { status: 204, text: '' },
  }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'left-draft');
  assert.match(r.reason, /DEVELOPER_REJECTED/);
  assert.deepEqual(writes(calls), ['PATCH /v1/appStoreVersions/v181/relationships/build', 'PATCH /v1/appStoreVersionLocalizations/L1']);
});

test('a version already waiting for review stops without writing', async () => {
  const waiting = { id: 'v181', attributes: { versionString: '1.8.1', appVersionState: 'WAITING_FOR_REVIEW' } };
  const { fetchImpl, calls } = fakeFetch(routes({ [`GET ${API}/v1/apps/APP1/appStoreVersions`]: { json: { data: [released, waiting] } } }));
  const r = await publishIos({ ...base, asc: asc(fetchImpl), mode: 'review' });
  assert.equal(r.outcome, 'stopped');
  assert.deepEqual(writes(calls), []);
});

test('the build wait polls until VALID and fails on INVALID', async () => {
  let n = 0;
  const { fetchImpl } = fakeFetch(routes({ [`GET ${API}/v1/builds`]: () => (++n < 3 ? { json: { data: [] } } : buildRow('VALID')) }));
  assert.equal((await publishIos({ ...base, asc: asc(fetchImpl), mode: 'draft' })).outcome, 'draft');
  const bad = fakeFetch(routes({ [`GET ${API}/v1/builds`]: buildRow('INVALID') }));
  await assert.rejects(publishIos({ ...base, asc: asc(bad.fetchImpl), mode: 'draft' }), /INVALID/);
});

test('findBuild filters by app, build number and version', async () => {
  const { fetchImpl, calls } = fakeFetch({ [`GET ${API}/v1/builds`]: buildRow('PROCESSING') });
  const b = await findBuild(asc(fetchImpl), { appId: 'APP1', version: '1.8.1', buildNumber: '45' });
  assert.equal(b.id, 'B45');
  const url = new URL(calls[0].url);
  assert.equal(url.searchParams.get('filter[app]'), 'APP1');
  assert.equal(url.searchParams.get('filter[version]'), '45');
  assert.equal(url.searchParams.get('filter[preReleaseVersion.version]'), '1.8.1');
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/release/test/app-store.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

`scripts/release/app-store.mjs`:

```js
// App Store Connect part of store-release.yml.
// CLI:
//   node scripts/release/app-store.mjs has-build --app client --version 1.8.1 --build-number 45
//     exits 0 when Apple already has that build (the upload is skipped), 3 when not.
//   node scripts/release/app-store.mjs publish --app client --mode check|draft|review \
//     [--version 1.8.1 --build-number 45 --notes-file apps/client/store-metadata/es/release-notes.txt]
// Env: ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 (the content of the .p8).
// Exit codes: 0 done, 2 stopped or left as a draft on purpose (the summary says why), 1 error.
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { request, jsonBody } from './lib/http.mjs';
import { appleToken } from './lib/jwt.mjs';
import { checkNotes } from './release-notes.mjs';
import {
  decideVersion, editableAppInfo, missingAgeRatingFields, reviewBlockers, OPEN_SUBMISSION_STATES, versionState,
} from './lib/app-store-decide.mjs';

const API = 'https://api.appstoreconnect.apple.com';
const POLL_MS = 60_000;
const MAX_WAIT_MS = 60 * 60_000;

export function createAsc({ keyId, issuerId, privateKeyPem, fetchImpl, sleep }) {
  let cached = null;
  const token = () => {
    // A token lives 14 minutes; renew it after 10 so a long build wait never sends an expired one.
    if (!cached || Date.now() - cached.at > 10 * 60_000) {
      cached = { value: appleToken({ keyId, issuerId, privateKeyPem }), at: Date.now() };
      if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${cached.value}`);
    }
    return cached.value;
  };
  const call = (method, path, payload) => {
    const extra = payload ? jsonBody(payload) : { headers: {} };
    return request(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token()}`, ...extra.headers },
      body: extra.body,
      fetchImpl,
      sleep,
    });
  };
  return {
    get: (path) => call('GET', path),
    post: (path, payload) => call('POST', path, payload),
    patch: (path, payload) => call('PATCH', path, payload),
  };
}

export async function findBuild(asc, { appId, version, buildNumber }) {
  const q = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': String(buildNumber),
    'filter[preReleaseVersion.version]': version,
    limit: '1',
  });
  const res = await asc.get(`/v1/builds?${q}`);
  return res.data[0] ?? null;
}

async function waitForValidBuild(asc, args, { sleep, log }) {
  const start = Date.now();
  for (let i = 0; ; i++) {
    const build = await findBuild(asc, args);
    const state = build?.attributes.processingState ?? 'NOT_FOUND';
    if (state === 'VALID') return build;
    if (state === 'INVALID' || state === 'FAILED') throw new Error(`Apple marked build ${args.buildNumber} as ${state}`);
    if (Date.now() - start > MAX_WAIT_MS) throw new Error(`build ${args.buildNumber} is still ${state} after 60 minutes`);
    if (i % 5 === 0) log(`waiting for Apple to process build ${args.buildNumber} (${state})`);
    await sleep(POLL_MS);
  }
}

async function listVersions(asc, appId) {
  const q = new URLSearchParams({ 'filter[platform]': 'IOS', limit: '200' });
  return (await asc.get(`/v1/apps/${appId}/appStoreVersions?${q}`)).data;
}

async function setNotes(asc, versionId, notes) {
  const locs = (await asc.get(`/v1/appStoreVersions/${versionId}/appStoreVersionLocalizations`)).data;
  if (locs.length !== 1 || locs[0].attributes.locale !== 'es-ES') {
    throw new Error(`expected one es-ES localization, found: ${locs.map((l) => l.attributes.locale).join(', ') || 'none'}`);
  }
  if (locs[0].attributes.whatsNew !== notes) {
    await asc.patch(`/v1/appStoreVersionLocalizations/${locs[0].id}`, {
      data: { type: 'appStoreVersionLocalizations', id: locs[0].id, attributes: { whatsNew: notes } },
    });
  }
}

export async function publishIos({ asc, appId, version, buildNumber, notes, mode, sleep, log = console.log }) {
  if (mode === 'check') {
    const versions = await listVersions(asc, appId);
    const live = versions.filter((v) => versionState(v) === 'READY_FOR_DISTRIBUTION').map((v) => v.attributes.versionString);
    const decision = version ? decideVersion(versions, version) : null;
    return { outcome: 'checked', reason: `live ${live.join(', ') || 'none'}${decision ? `; ${version}: ${decision.action}${decision.reason ? ` (${decision.reason})` : ''}` : ''}` };
  }

  const build = await waitForValidBuild(asc, { appId, version, buildNumber }, { sleep, log });
  const decision = decideVersion(await listVersions(asc, appId), version);
  if (decision.action === 'stop') return { outcome: 'stopped', reason: decision.reason };

  let versionId;
  if (decision.action === 'create') {
    const created = await asc.post('/v1/appStoreVersions', {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: version, releaseType: 'AFTER_APPROVAL' },
        relationships: { app: { data: { type: 'apps', id: appId } }, build: { data: { type: 'builds', id: build.id } } },
      },
    });
    versionId = created.data.id;
  } else {
    versionId = decision.version.id;
    await asc.patch(`/v1/appStoreVersions/${versionId}/relationships/build`, { data: { type: 'builds', id: build.id } });
  }
  await setNotes(asc, versionId, notes);
  if (mode === 'draft') return { outcome: 'draft', reason: `version ${version} has build ${buildNumber} and the notes` };

  const info = editableAppInfo((await asc.get(`/v1/apps/${appId}/appInfos`)).data);
  const missingAge = info
    ? missingAgeRatingFields((await asc.get(`/v1/appInfos/${info.id}/ageRatingDeclaration`)).data.attributes)
    : [];
  const q = new URLSearchParams({ 'filter[app]': appId, 'filter[platform]': 'IOS', 'filter[state]': OPEN_SUBMISSION_STATES.join(','), limit: '10' });
  const openSubmissions = (await asc.get(`/v1/reviewSubmissions?${q}`)).data;
  const blockers = reviewBlockers({
    versionState: decision.action === 'create' ? 'PREPARE_FOR_SUBMISSION' : versionState(decision.version),
    buildState: build.attributes.processingState, buildAttached: true, notesSet: Boolean(notes),
    missingAge, openSubmissions, appInfoFound: Boolean(info),
  });
  if (blockers.length) {
    return { outcome: 'left-draft', reason: `not sent to review: ${blockers.join('; ')}. Send it from App Store Connect.` };
  }

  const submission = await asc.post('/v1/reviewSubmissions', {
    data: { type: 'reviewSubmissions', attributes: { platform: 'IOS' }, relationships: { app: { data: { type: 'apps', id: appId } } } },
  });
  const submissionId = submission.data.id;
  try {
    await asc.post('/v1/reviewSubmissionItems', {
      data: {
        type: 'reviewSubmissionItems',
        relationships: {
          reviewSubmission: { data: { type: 'reviewSubmissions', id: submissionId } },
          appStoreVersion: { data: { type: 'appStoreVersions', id: versionId } },
        },
      },
    });
  } catch (err) {
    throw new Error(`${err.message}\nThe empty review submission ${submissionId} now exists and cannot be deleted by API: check App Store Connect before running again.`);
  }
  try {
    await asc.patch(`/v1/reviewSubmissions/${submissionId}`, {
      data: { type: 'reviewSubmissions', id: submissionId, attributes: { submitted: true } },
    });
  } catch (err) {
    if (err.status === 409) {
      throw new Error(`${err.message}\nApple says the version is not ready: do not retry. Another submission is usually open; check App Store Connect.`);
    }
    throw err;
  }
  return { outcome: 'submitted', reason: `version ${version} (build ${buildNumber}) is waiting for review` };
}

function credentials() {
  const { ASC_KEY_ID, ASC_ISSUER_ID, ASC_API_KEY_P8 } = process.env;
  if (!ASC_KEY_ID || !ASC_ISSUER_ID || !ASC_API_KEY_P8) throw new Error('ASC_KEY_ID, ASC_ISSUER_ID and ASC_API_KEY_P8 must be set');
  return { keyId: ASC_KEY_ID, issuerId: ASC_ISSUER_ID, privateKeyPem: ASC_API_KEY_P8 };
}

function appStoreId(app) {
  return JSON.parse(readFileSync(`apps/${app}/eas.json`, 'utf8')).submit.production.ios.ascAppId;
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      app: { type: 'string' }, mode: { type: 'string' }, version: { type: 'string' },
      'build-number': { type: 'string' }, 'notes-file': { type: 'string' },
    },
  });
  const asc = createAsc(credentials());
  const appId = appStoreId(values.app);
  if (positionals[0] === 'has-build') {
    const build = await findBuild(asc, { appId, version: values.version, buildNumber: values['build-number'] });
    console.log(build ? `Apple already has build ${values['build-number']}` : `Apple does not have build ${values['build-number']}`);
    process.exit(build ? 0 : 3);
  }
  if (positionals[0] !== 'publish') throw new Error('usage: app-store.mjs has-build|publish ...');
  if (!['check', 'draft', 'review'].includes(values.mode)) throw new Error(`unknown mode ${values.mode}`);
  let notes = '';
  if (values.mode !== 'check') {
    const checked = checkNotes(readFileSync(values['notes-file'], 'utf8'));
    if (checked.problems.length) throw new Error(`${values['notes-file']}: ${checked.problems.join(', ')}`);
    notes = checked.text;
  }
  const result = await publishIos({
    asc, appId, version: values.version, buildNumber: values['build-number'], notes, mode: values.mode,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  });
  summary(`- App Store, ${values.app}: **${result.outcome}**. ${result.reason}`);
  process.exit(['stopped', 'left-draft'].includes(result.outcome) ? 2 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/release/test/app-store.test.mjs`
Expected: PASS, 11 tests.

- [ ] **Step 5: Run every release test**

Run: `pnpm test:release`
Expected: `running 7 test files`, PASS, 46 tests.

- [ ] **Step 6: Commit**

```bash
git add scripts/release/app-store.mjs scripts/release/test/app-store.test.mjs
git commit -m "feat(release): App Store Connect flow (version, notes, review) and its CLI"
```

---

### Task 7: Google Play plan and flow

**Files:**
- Create: `scripts/release/google-play.mjs`
- Test: `scripts/release/test/google-play.test.mjs`

- [ ] **Step 1: Write the failing test**

`scripts/release/test/google-play.test.mjs`:

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { planPlay, publishAndroid, createPlay } from '../google-play.mjs';
import { fakeFetch } from './fake-fetch.mjs';

const PKG = 'app.tricigo.client';
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PKG}`;
const UPLOAD = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PKG}`;
const AAB = 'https://expo.dev/artifacts/eas/x.aab';
const sa = {
  client_email: 'ci@x.iam.gserviceaccount.com',
  token_uri: 'https://oauth2.googleapis.com/token',
  private_key: generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }),
};
const live = { name: '1.8.0 (40)', versionCodes: ['40'], status: 'completed' };
const args = { packageName: PKG, version: '1.8.1', versionCode: '41', aabUrl: AAB, notes: 'Novedades', log: () => {} };

const routes = (over = {}) => ({
  'POST https://oauth2.googleapis.com/token': { json: { access_token: 'ya29.token' } },
  [`POST ${API}/edits`]: { json: { id: 'E1' } },
  [`GET ${API}/edits/E1/tracks/production`]: { json: { track: 'production', releases: [live] } },
  [`GET ${AAB}`]: { bytes: Buffer.from('fake-aab') },
  [`POST ${UPLOAD}/edits/E1/bundles`]: { json: { versionCode: 41 } },
  [`PUT ${API}/edits/E1/tracks/production`]: { json: {} },
  [`POST ${API}/edits/E1:validate`]: { json: {} },
  [`POST ${API}/edits/E1:commit`]: { json: { id: 'E1' } },
  [`DELETE ${API}/edits/E1`]: { status: 204, text: '' },
  ...over,
});
const steps = (calls) => calls.map((c) => `${c.method} ${c.url.replace(API, '').replace(UPLOAD, 'UPLOAD').replace(AAB, 'AAB').split('?')[0]}`);
const play = (fetchImpl) => createPlay({ serviceAccount: sa, fetchImpl, sleep: async () => {} });

test('planPlay uploads a new version code as one release with es-419 notes', () => {
  const plan = planPlay({ releases: [live] }, { versionCode: '41', version: '1.8.1', status: 'draft', notes: 'N' });
  assert.equal(plan.upload, true);
  assert.deepEqual(plan.track, {
    track: 'production',
    releases: [{ name: '1.8.1 (41)', versionCodes: ['41'], status: 'draft', releaseNotes: [{ language: 'es-419', text: 'N' }] }],
  });
});

test('planPlay reuses a draft of the same version code and leaves a completed one alone', () => {
  const draft = { name: '1.8.1 (41)', versionCodes: ['41'], status: 'draft' };
  const again = planPlay({ releases: [live, draft] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.equal(again.upload, false);
  assert.equal(again.commit, true);
  assert.equal(again.track.releases[0].status, 'completed');
  const done = planPlay({ releases: [{ ...draft, status: 'completed' }] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.deepEqual([done.upload, done.commit, done.outcome], [false, false, 'already']);
});

test('planPlay stops on a staged or halted release of the same version code', () => {
  const staged = { name: '1.8.1 (41)', versionCodes: ['41'], status: 'inProgress' };
  const plan = planPlay({ releases: [staged] }, { versionCode: '41', version: '1.8.1', status: 'completed', notes: 'N' });
  assert.deepEqual([plan.commit, plan.outcome], [false, 'stopped']);
});

test('planPlay never replaces a staged or halted rollout of another version code', () => {
  for (const status of ['inProgress', 'halted']) {
    const other = { name: '1.8.0 (40)', versionCodes: ['40'], status, userFraction: 0.2 };
    const plan = planPlay({ releases: [live, other] }, { versionCode: '41', version: '1.8.1', status: 'draft', notes: 'N' });
    assert.deepEqual([plan.upload, plan.commit, plan.outcome], [false, false, 'stopped'], status);
    assert.match(plan.reason, /1\.8\.0 \(40\)/);
  }
});

test('draft: token, edit, track, download, upload, track update, validate, commit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl });
  assert.equal(r.outcome, 'draft');
  assert.deepEqual(steps(calls), [
    'POST https://oauth2.googleapis.com/token', 'POST /edits', 'GET /edits/E1/tracks/production', 'GET AAB',
    'POST UPLOAD/edits/E1/bundles', 'PUT /edits/E1/tracks/production', 'POST /edits/E1:validate', 'POST /edits/E1:commit',
  ]);
  const upload = calls.find((c) => c.url.startsWith(UPLOAD));
  assert.equal(new URL(upload.url).searchParams.get('uploadType'), 'media');
  assert.equal(upload.headers['Content-Type'], 'application/octet-stream');
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PUT').body).releases[0].status, 'draft');
});

test('review sends the release as completed', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl });
  assert.equal(r.outcome, 'submitted');
  assert.equal(JSON.parse(calls.find((c) => c.method === 'PUT').body).releases[0].status, 'completed');
});

test('check mode reads the track and deletes the edit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes());
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'check', fetchImpl });
  assert.equal(r.outcome, 'checked');
  assert.deepEqual(steps(calls).slice(1), ['POST /edits', 'GET /edits/E1/tracks/production', 'DELETE /edits/E1']);
});

test('a version code Play does not confirm fails and deletes the edit, with no commit', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({ [`POST ${UPLOAD}/edits/E1/bundles`]: { json: { versionCode: 99 } } }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl }), /99.*41/);
  assert.ok(!steps(calls).includes('POST /edits/E1:commit'));
  assert.ok(steps(calls).includes('DELETE /edits/E1'));
});

test('an already completed version code commits nothing', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({
    [`GET ${API}/edits/E1/tracks/production`]: { json: { track: 'production', releases: [{ name: '1.8.1 (41)', versionCodes: ['41'], status: 'completed' }] } },
  }));
  const r = await publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl });
  assert.equal(r.outcome, 'already');
  assert.ok(!steps(calls).some((s) => s.includes(':commit') || s.includes('UPLOAD')));
});

test('a commit refused after a rejection asks for the console', async () => {
  const { fetchImpl } = fakeFetch(routes({
    [`POST ${API}/edits/E1:commit`]: { status: 400, json: { error: { message: 'Changes cannot be sent for review automatically. Please set the query parameter changesNotSentForReview to true.' } } },
  }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'review', fetchImpl }), /Play Console/);
});

test('the upload is a POST and is not retried on 503', async () => {
  const { fetchImpl, calls } = fakeFetch(routes({ [`POST ${UPLOAD}/edits/E1/bundles`]: { status: 503, text: 'busy' } }));
  await assert.rejects(publishAndroid({ ...args, play: play(fetchImpl), mode: 'draft', fetchImpl }));
  assert.equal(calls.filter((c) => c.url.startsWith(UPLOAD)).length, 1);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test scripts/release/test/google-play.test.mjs`
Expected: FAIL, module not found.

- [ ] **Step 3: Write the implementation**

`scripts/release/google-play.mjs`:

```js
// Google Play part of store-release.yml. Everything goes in one edit: an error
// before the commit deletes it and leaves nothing in Play Console.
// CLI: node scripts/release/google-play.mjs --app client --mode check|draft|review \
//        [--version 1.8.1 --version-code 41 --aab-url <EAS url> --notes-file <path>]
// Env: PLAY_SERVICE_ACCOUNT_JSON (the content of the service account JSON key).
// Exit codes: 0 done, 2 stopped on purpose, 1 error.
import { appendFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { request, jsonBody } from './lib/http.mjs';
import { googleAssertion } from './lib/jwt.mjs';
import { checkNotes } from './release-notes.mjs';

const HOST = 'https://androidpublisher.googleapis.com';

export function planPlay(track, { versionCode, version, status, notes }) {
  const code = String(versionCode);
  const releases = track?.releases ?? [];
  // tracks.update replaces the whole list: a staged or halted rollout of another version
  // code would be dropped with its userFraction. That stays in Play Console.
  const staged = releases.find(
    (r) => ['inProgress', 'halted'].includes(r.status) && !(r.versionCodes ?? []).map(String).includes(code),
  );
  if (staged) {
    return { upload: false, commit: false, outcome: 'stopped', reason: `${staged.name} is ${staged.status} in production; finish or halt it in Play Console first` };
  }
  const existing = releases.find((r) => (r.versionCodes ?? []).map(String).includes(code));
  const release = { name: `${version} (${code})`, versionCodes: [code], status, releaseNotes: [{ language: 'es-419', text: notes }] };
  const update = { track: 'production', releases: [release] };
  if (!existing) return { upload: true, commit: true, track: update };
  if (existing.status === 'completed') {
    return { upload: false, commit: false, outcome: 'already', reason: `version code ${code} is already completed in production` };
  }
  if (existing.status !== 'draft') {
    return { upload: false, commit: false, outcome: 'stopped', reason: `version code ${code} is ${existing.status} in production; change it in Play Console` };
  }
  return { upload: false, commit: true, track: update };
}

export function createPlay({ serviceAccount, fetchImpl, sleep }) {
  let token;
  const auth = async () => {
    if (token) return token;
    const assertion = googleAssertion({
      clientEmail: serviceAccount.client_email,
      privateKeyPem: serviceAccount.private_key,
      tokenUri: serviceAccount.token_uri,
    });
    const res = await request(serviceAccount.token_uri, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
      fetchImpl,
      sleep,
      safeToRetry: true,
    });
    token = res.access_token;
    if (process.env.GITHUB_ACTIONS) console.log(`::add-mask::${token}`);
    return token;
  };
  const call = async (method, url, { payload, bytes, safeToRetry } = {}) => {
    const headers = { Authorization: `Bearer ${await auth()}` };
    let body;
    if (payload) {
      const json = jsonBody(payload);
      Object.assign(headers, json.headers);
      body = json.body;
    }
    if (bytes) {
      headers['Content-Type'] = 'application/octet-stream';
      body = bytes;
    }
    return request(url, { method, headers, body, fetchImpl, sleep, safeToRetry });
  };
  return { call };
}

export async function publishAndroid({ play, packageName, version, versionCode, aabUrl, notes, mode, fetchImpl = globalThis.fetch, log = console.log }) {
  const api = `${HOST}/androidpublisher/v3/applications/${packageName}`;
  const edit = await play.call('POST', `${api}/edits`, { payload: {}, safeToRetry: true });
  const editUrl = `${api}/edits/${edit.id}`;
  let committed = false;
  try {
    const track = await play.call('GET', `${editUrl}/tracks/production`);
    if (mode === 'check') {
      const releases = (track.releases ?? []).map((r) => `${r.name} ${r.status}`).join(', ') || 'none';
      return { outcome: 'checked', reason: `production track: ${releases}` };
    }
    const plan = planPlay(track, { versionCode, version, status: mode === 'review' ? 'completed' : 'draft', notes });
    if (!plan.commit) return { outcome: plan.outcome, reason: plan.reason };
    if (plan.upload) {
      const res = await fetchImpl(aabUrl);
      if (!res.ok) throw new Error(`could not download the .aab from EAS: HTTP ${res.status}`);
      const bytes = Buffer.from(await res.arrayBuffer());
      log(`uploading ${(bytes.length / 1e6).toFixed(1)} MB to Play`);
      const uploaded = await play.call('POST', `${HOST}/upload/androidpublisher/v3/applications/${packageName}/edits/${edit.id}/bundles?uploadType=media`, { bytes });
      if (String(uploaded.versionCode) !== String(versionCode)) {
        throw new Error(`Play read version code ${uploaded.versionCode} from the .aab, but EAS built ${versionCode}`);
      }
    }
    await play.call('PUT', `${editUrl}/tracks/production`, { payload: plan.track });
    await play.call('POST', `${editUrl}:validate`, { payload: {}, safeToRetry: true });
    try {
      await play.call('POST', `${editUrl}:commit`, { payload: {} });
    } catch (err) {
      if (/changesNotSentForReview/.test(err.message)) {
        throw new Error(`${err.message}\nPlay will not send these changes to review automatically after a rejection: send them from Play Console.`);
      }
      throw err;
    }
    committed = true;
    return mode === 'review'
      ? { outcome: 'submitted', reason: `${version} (${versionCode}) sent to review in production` }
      : { outcome: 'draft', reason: `${version} (${versionCode}) is a draft in production` };
  } finally {
    if (!committed) {
      await play.call('DELETE', editUrl).catch((err) => log(`could not delete edit ${edit.id}: ${err.message}`));
    }
  }
}

function summary(line) {
  console.log(line);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`);
}

async function main(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      app: { type: 'string' }, mode: { type: 'string' }, version: { type: 'string' },
      'version-code': { type: 'string' }, 'aab-url': { type: 'string' }, 'notes-file': { type: 'string' },
    },
  });
  if (!['check', 'draft', 'review'].includes(values.mode)) throw new Error(`unknown mode ${values.mode}`);
  const raw = process.env.PLAY_SERVICE_ACCOUNT_JSON;
  if (!raw) throw new Error('PLAY_SERVICE_ACCOUNT_JSON must be set');
  const play = createPlay({ serviceAccount: JSON.parse(raw) });
  const packageName = JSON.parse(readFileSync(`apps/${values.app}/app.json`, 'utf8')).expo.android.package;
  let notes = '';
  if (values.mode !== 'check') {
    const checked = checkNotes(readFileSync(values['notes-file'], 'utf8'));
    if (checked.problems.length) throw new Error(`${values['notes-file']}: ${checked.problems.join(', ')}`);
    notes = checked.text;
  }
  const result = await publishAndroid({
    play, packageName, version: values.version, versionCode: values['version-code'], aabUrl: values['aab-url'], notes, mode: values.mode,
  });
  summary(`- Google Play, ${values.app}: **${result.outcome}**. ${result.reason}`);
  process.exit(result.outcome === 'stopped' ? 2 : 0);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`::error::${err.message}`);
    process.exit(1);
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test scripts/release/test/google-play.test.mjs`
Expected: PASS, 11 tests. Then `pnpm test:release`: `running 8 test files`, 57 tests. If the 503 test sees a commit, the upload call is being retried: the upload must not pass `safeToRetry`.

- [ ] **Step 5: Commit**

```bash
git add scripts/release/google-play.mjs scripts/release/test/google-play.test.mjs
git commit -m "feat(release): Google Play flow in one edit, and its CLI"
```

---

### Task 8: The workflow

**Files:**
- Create: `.github/workflows/store-release.yml`

- [ ] **Step 1: Write the workflow**

`.github/workflows/store-release.yml`:

```yaml
# Publish the passenger and driver apps to Google Play and the App Store.
#
# Runs only by hand, from master or release/<version>. Builds come from EAS (a finished
# production build of the same commit is reused), then the publish job waits for
# Eduardo's approval in the `stores` environment, the only place the store keys live.
# A pull_request run has GITHUB_REF refs/pull/N/merge, which the environment rejects.
#
# Modes: check (read the stores, write nothing), draft (leave everything loaded in both
# consoles), review (send to review). Release notes: apps/<app>/store-metadata/es/release-notes.txt.
# Setup and how to run it: docs/runbooks/store-release.md.

name: Publish to the stores

on:
  workflow_dispatch:
    inputs:
      app:
        description: 'Which app'
        type: choice
        options: [both, client, driver]
        default: both
      platform:
        description: 'Which platform'
        type: choice
        options: [all, ios, android]
        default: all
      mode:
        description: 'check = read only; draft = load everything without sending; review = send to review'
        type: choice
        options: [check, draft, review]
        default: check

permissions:
  contents: read

concurrency:
  group: store-release
  cancel-in-progress: false

jobs:
  preflight:
    name: Preflight
    runs-on: ubuntu-latest
    timeout-minutes: 5
    outputs:
      version: ${{ steps.pre.outputs.version }}
      legs: ${{ steps.pre.outputs.legs }}
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - id: pre
        name: Branch, versions and release notes
        env:
          APP: ${{ inputs.app }}
          PLATFORM: ${{ inputs.platform }}
        run: node scripts/release/preflight.mjs "$APP" "$PLATFORM"

  build:
    name: Build ${{ matrix.app }} ${{ matrix.platform }}
    needs: preflight
    if: inputs.mode != 'check'
    runs-on: ubuntu-latest
    timeout-minutes: 60
    strategy:
      fail-fast: false
      matrix:
        include: ${{ fromJSON(needs.preflight.outputs.legs) }}
    steps:
      - uses: actions/checkout@v4
      - name: Setup pnpm
        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4.3.0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: pnpm
      - name: Setup Expo & EAS
        uses: expo/expo-github-action@c7b66a9c327a43a8fa7c0158e7f30d6040d2481e # 8.2.1
        with:
          eas-version: 24.7.0
          token: ${{ secrets.EXPO_TOKEN }}
      - run: pnpm install --frozen-lockfile
      - name: Reuse or build
        working-directory: apps/${{ matrix.app }}
        env:
          PLATFORM: ${{ matrix.platform }}
          VERSION: ${{ needs.preflight.outputs.version }}
          SHA: ${{ github.sha }}
        run: |
          eas build:list --platform "$PLATFORM" --status finished --git-commit-hash "$SHA" \
            --app-version "$VERSION" --limit 10 --json --non-interactive > "$RUNNER_TEMP/builds.json"
          set +e
          node ../../scripts/release/lib/eas.mjs pick --platform "$PLATFORM" --version "$VERSION" --commit "$SHA" \
            < "$RUNNER_TEMP/builds.json" > "$RUNNER_TEMP/build.json"
          rc=$?
          set -e
          if [ "$rc" -eq 0 ]; then
            echo "Reusing EAS build $(node -p "require(process.env.RUNNER_TEMP + '/build.json').id")"
          elif [ "$rc" -eq 3 ]; then
            eas build --platform "$PLATFORM" --profile production --non-interactive --wait --json > "$RUNNER_TEMP/new.json"
            node ../../scripts/release/lib/eas.mjs pick --platform "$PLATFORM" --version "$VERSION" --commit "$SHA" \
              < "$RUNNER_TEMP/new.json" > "$RUNNER_TEMP/build.json"
          else
            exit "$rc"
          fi
          echo "Build: $(cat "$RUNNER_TEMP/build.json")"

  publish:
    name: Publish ${{ matrix.app }} ${{ matrix.platform }}
    needs: [preflight, build]
    if: >-
      always() && needs.preflight.result == 'success' &&
      (needs.build.result == 'success' || (inputs.mode == 'check' && needs.build.result == 'skipped'))
    runs-on: ubuntu-latest
    environment: stores
    timeout-minutes: 90
    strategy:
      fail-fast: false
      matrix:
        include: ${{ fromJSON(needs.preflight.outputs.legs) }}
    env:
      APP: ${{ matrix.app }}
      PLATFORM: ${{ matrix.platform }}
      MODE: ${{ inputs.mode }}
      VERSION: ${{ needs.preflight.outputs.version }}
      SHA: ${{ github.sha }}
      NOTES: apps/${{ matrix.app }}/store-metadata/es/release-notes.txt
    steps:
      - uses: actions/checkout@v4
      - name: Setup pnpm
        if: inputs.mode != 'check'
        uses: pnpm/action-setup@b906affcce14559ad1aafd4ab0e942779e9f58b1 # v4.3.0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: ${{ inputs.mode != 'check' && 'pnpm' || '' }}
      - name: Setup Expo & EAS
        if: inputs.mode != 'check'
        uses: expo/expo-github-action@c7b66a9c327a43a8fa7c0158e7f30d6040d2481e # 8.2.1
        with:
          eas-version: 24.7.0
          token: ${{ secrets.EXPO_TOKEN }}
      - if: inputs.mode != 'check'
        run: pnpm install --frozen-lockfile

      - name: Find the build
        id: build
        if: inputs.mode != 'check'
        working-directory: apps/${{ matrix.app }}
        run: |
          eas build:list --platform "$PLATFORM" --status finished --git-commit-hash "$SHA" \
            --app-version "$VERSION" --limit 10 --json --non-interactive > "$RUNNER_TEMP/builds.json"
          node ../../scripts/release/lib/eas.mjs pick --platform "$PLATFORM" --version "$VERSION" --commit "$SHA" \
            < "$RUNNER_TEMP/builds.json" > "$RUNNER_TEMP/build.json" \
            || { echo "::error::No finished EAS production build of $SHA for $PLATFORM $VERSION"; exit 1; }
          node -e "
            const b = require(process.env.RUNNER_TEMP + '/build.json');
            require('fs').appendFileSync(process.env.GITHUB_OUTPUT, 'id=' + b.id + '\nnumber=' + b.buildNumber + '\nurl=' + b.archiveUrl + '\n');
          "

      - name: Upload to App Store Connect
        if: matrix.platform == 'ios' && inputs.mode != 'check'
        working-directory: apps/${{ matrix.app }}
        env:
          ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
          ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
          ASC_API_KEY_P8: ${{ secrets.ASC_API_KEY_P8 }}
          BUILD_ID: ${{ steps.build.outputs.id }}
          BUILD_NUMBER: ${{ steps.build.outputs.number }}
        run: |
          set +e
          (cd ../.. && node scripts/release/app-store.mjs has-build --app "$APP" --version "$VERSION" --build-number "$BUILD_NUMBER")
          rc=$?
          set -e
          if [ "$rc" -eq 0 ]; then exit 0; fi
          if [ "$rc" -ne 3 ]; then exit "$rc"; fi
          umask 077
          printf '%s' "$ASC_API_KEY_P8" > "$RUNNER_TEMP/asc.p8"
          # eas-cli 24.7.0 takes the App Store key for `submit` only from eas.json or from EAS
          # (IosSubmitCommand.resolveAscApiKeySource), not from EXPO_ASC_* variables. This edits
          # the runner's copy only; nothing is committed.
          node -e "
            const fs = require('fs');
            const j = JSON.parse(fs.readFileSync('eas.json', 'utf8'));
            Object.assign(j.submit.production.ios, {
              ascApiKeyPath: process.env.RUNNER_TEMP + '/asc.p8',
              ascApiKeyId: process.env.ASC_KEY_ID,
              ascApiKeyIssuerId: process.env.ASC_ISSUER_ID,
            });
            fs.writeFileSync('eas.json', JSON.stringify(j, null, 2));
          "
          eas submit -p ios --profile production --id "$BUILD_ID" --non-interactive --no-auto-testflight-setup

      - name: Delete the App Store key file
        if: always() && matrix.platform == 'ios'
        run: rm -f "$RUNNER_TEMP/asc.p8"

      - name: App Store version, notes and review
        if: matrix.platform == 'ios'
        env:
          ASC_KEY_ID: ${{ secrets.ASC_KEY_ID }}
          ASC_ISSUER_ID: ${{ secrets.ASC_ISSUER_ID }}
          ASC_API_KEY_P8: ${{ secrets.ASC_API_KEY_P8 }}
          BUILD_NUMBER: ${{ steps.build.outputs.number }}
        run: >-
          node scripts/release/app-store.mjs publish --app "$APP" --mode "$MODE" --version "$VERSION"
          --build-number "$BUILD_NUMBER" --notes-file "$NOTES"

      - name: Google Play upload, notes and review
        if: matrix.platform == 'android'
        env:
          PLAY_SERVICE_ACCOUNT_JSON: ${{ secrets.PLAY_SERVICE_ACCOUNT_JSON }}
          VERSION_CODE: ${{ steps.build.outputs.number }}
          AAB_URL: ${{ steps.build.outputs.url }}
        run: >-
          node scripts/release/google-play.mjs --app "$APP" --mode "$MODE" --version "$VERSION"
          --version-code "$VERSION_CODE" --aab-url "$AAB_URL" --notes-file "$NOTES"

  summary:
    name: Summary
    needs: [preflight, publish]
    if: always() && needs.preflight.result == 'success'
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: What is left by hand
        env:
          VERSION: ${{ needs.preflight.outputs.version }}
          MODE: ${{ inputs.mode }}
          RESULT: ${{ needs.publish.result }}
        run: |
          {
            echo "## Store release $VERSION ($MODE): publish $RESULT"
            echo
            echo "Each publish job's summary has the store state. Left by hand:"
            echo "- In draft mode, look at both consoles and send each app to review."
            echo "- After both stores publish: raise client_latest_version and driver_latest_version (admin, Settings > Platform config)."
            echo "- Then merge the version bump into master, so OTA updates target $VERSION."
          } >> "$GITHUB_STEP_SUMMARY"
```

Notes for the implementer:
- In `check` mode `steps.build` is skipped, so `BUILD_NUMBER` and `AAB_URL` are empty strings. `app-store.mjs publish` and `google-play.mjs` ignore them in that mode; `--version "$VERSION"` still lets the App Store check report what it would do.
- `parseArgs` treats `--build-number ""` as an empty string; that is fine for `check`.
- `setup-node` with `cache: ''` disables the cache; with `pnpm` and no pnpm installed it would fail, hence the expression.
- GitHub lists a `workflow_dispatch` workflow only once the file is on the default branch. The first `check` run therefore happens after the merge, and a `release/<version>` branch must start from a master that already has this file.
- `eas submit` reads the App Store key only from `submit.production.ios` in `eas.json` or from EAS (read in eas-cli 24.7.0, `build/submit/ios/IosSubmitCommand.js`, `resolveAscApiKeySource`). That is why the step writes the three fields into the runner's copy of `eas.json`, exactly as the 1.7.3 and 1.8.0 uploads did on Eduardo's PC.
- The edited `eas.json` stays in the runner's checkout until the job ends; no later step reads it, and the key file it points to is deleted by the next step.

- [ ] **Step 2: Parse it**

Run: `node -e "const y=require('C:/Users/Eduardo/TriciGo/node_modules/yaml'); const d=y.parse(require('fs').readFileSync('.github/workflows/store-release.yml','utf8')); console.log(Object.keys(d.jobs).join(','), d.jobs.publish.environment)"`
Expected: `preflight,build,publish,summary stores`.

- [ ] **Step 3: Check the pinned actions and eas-cli version match the other EAS workflows**

Run: `grep -hE "uses: (pnpm|expo)/|eas-version" .github/workflows/eas-build.yml .github/workflows/store-release.yml | sort | uniq -c`
Expected: each line appears in both files (counts are multiples), no second SHA for the same action.

- [ ] **Step 4: Commit**

```bash
git add .github/workflows/store-release.yml
git commit -m "ci(release): store-release workflow with approval before the store keys"
```

---

### Task 9: CI, review map and docs

**Files:**
- Modify: `.github/workflows/ci.yml` (step "Review map, PR gate and cross-review tests")
- Modify: `docs/review/areas.json` (`areas.access.paths`)
- Create: `docs/runbooks/store-release.md`
- Modify: `CLAUDE.md` (section "Publicar una versión en las tiendas")

- [ ] **Step 1: Run the release tests and the notes check in CI**

In `.github/workflows/ci.yml`, after the step `Review map, PR gate and cross-review tests`, add:

```yaml
      # The store release scripts (store-release.yml) have their own tests, with no
      # network, and the release notes of both apps must fit Google Play's 500 characters.
      - name: Store release scripts and release notes
        run: |
          pnpm test:release
          pnpm check:release-notes
```

- [ ] **Step 2: Put the scripts in the access area**

In `docs/review/areas.json`, in `areas.access.paths`, after `"^scripts/sql/"`, add `"^scripts/release/"`.

Run: `pnpm test:review-areas`
Expected: PASS.
Run: `printf 'scripts/release/app-store.mjs\0' | node scripts/review-areas.mjs --stdin`
Expected: the output lists the `access` area.

- [ ] **Step 3: Write the runbook**

`docs/runbooks/store-release.md`:

```markdown
# Publishing the apps to the stores

`store-release.yml` builds both apps on EAS and publishes them to Google Play and the
App Store. Design: `docs/superpowers/specs/2026-11-22-store-release-automation-design.md`.

## One-time setup (Eduardo)

### Google Play service account

1. Google Cloud Console, in the project linked to Play Console (Play Console > Setup >
   API access shows it): IAM & Admin > Service accounts > Create service account. Name it
   `tricigo-store-release`. It needs no Google Cloud role.
2. APIs & Services > Library > "Google Play Android Developer API" > Enable.
3. In the service account: Keys > Add key > JSON. The file downloads once. Do not commit it
   or paste it anywhere but the GitHub secret below.
4. Play Console > Users and permissions > Invite new users: the service account e-mail. App
   permissions for TriciGo and TriciGo Conductor: "Release to production, exclude devices, and
   use Play App Signing", "Release apps to testing tracks" and "View app information". It can
   take up to 24 hours before the API accepts the account.

### App Store Connect key (recommended)

Users and Access > Integrations > App Store Connect API > a new key with the **App Manager**
role. Keep the Admin key `4842VLU5R9` out of GitHub.

### GitHub environment `stores`

Settings > Environments > New environment `stores`:

- Required reviewers: Eduardo. Leave "Prevent self-reviews" off.
- Deployment branches and tags: "Selected branches and tags", add `master` and `release/*`.
- Environment secrets:
  - `ASC_API_KEY_P8`: the whole content of the `.p8` file, including the BEGIN and END lines;
  - `ASC_KEY_ID` and `ASC_ISSUER_ID`;
  - `PLAY_SERVICE_ACCOUNT_JSON`: the whole content of the JSON key.

Then run the workflow in `check` mode from master.

## A release

1. Branch `release/<version>` from master, bump `expo.version` in both `app.json` files, and
   write `apps/<app>/store-metadata/es/release-notes.txt` (500 characters at most, tú).
2. Push it and open the PR, but do not merge it yet: until both stores publish, OTA updates
   must keep targeting the version the fleet runs.
3. Actions > Publish to the stores > Run workflow, branch `release/<version>`, mode `draft`
   the first times, `review` once trusted.
4. When the builds finish, GitHub asks Eduardo to approve the `stores` deployment.
5. The run summary says what each store got. In `draft`, check both consoles and send.
6. After both stores publish: raise `client_latest_version` and `driver_latest_version`, then
   merge the release PR.

## When it stops

| Message | What to do |
|---|---|
| `version X is WAITING_FOR_REVIEW` (or `IN_REVIEW`) | Nothing: it is already in review |
| `... is REJECTED; resubmit it from App Store Connect` | Fix it and resubmit from the console |
| `not sent to review: review submission ... is ...` | Another submission is open; send this one from the console |
| `empty review submission ... cannot be deleted by API` | Check App Store Connect before any new run |
| `Play will not send these changes to review automatically` | Send them from Play Console |
| `... is inProgress in production` (or `halted`) | Finish or halt the staged rollout in Play Console, then run again |
| `the version is DEVELOPER_REJECTED; only a version in PREPARE_FOR_SUBMISSION is sent` | The build and notes are set: send it from App Store Connect |

Running again is safe: the builds of the same commit are reused, the App Store version is
reused while it is editable, and Play skips a version code it already has.
```

- [ ] **Step 4: Point CLAUDE.md at it**

In `CLAUDE.md`, section `### Publicar una versión en las tiendas: qué funcionó y qué no`, insert right after the heading:

```markdown
**Desde #<PR> se publica con `store-release.yml`** (Actions → "Publish to the stores"): compila en EAS, sube a las dos tiendas y deja borrador o manda a revisión, con las claves en el environment `stores`, que pide la aprobación de Eduardo. Corre solo desde `master` o `release/<versión>`. Configuración y uso: `docs/runbooks/store-release.md`. Lo que sigue describe el camino a mano, que sigue sirviendo si el workflow se para.
```

Replace `#<PR>` with the PR number once it exists.

- [ ] **Step 5: Run everything that this plan touches**

Run, each separately, and keep the output for the PR:
- `pnpm test:release` → `running 8 test files`, 57 tests, PASS
- `npx -y node@20 scripts/release/run-tests.mjs` → the same, on the Node of the CI job
- `pnpm check:release-notes` → two `ok`
- `pnpm test:review-areas` → PASS
- `pnpm test:pr-gate` → PASS
- `pnpm check:i18n` → unchanged
- `node --test packages/utils/src/__tests__/copyTuteo.test.ts` cannot run with plain node (TypeScript); run `pnpm --filter @tricigo/utils exec vitest run src/__tests__/copyTuteo.test.ts` instead → PASS with the new release notes read.

- [ ] **Step 6: Commit**

```bash
git add .github/workflows/ci.yml docs/review/areas.json docs/runbooks/store-release.md CLAUDE.md
git commit -m "docs(release): runbook, CI step and review map for the store release"
```

---

### Task 10: Reviews and PR

- [ ] **Step 1:** `pnpm review:areas` on the branch: expect `access` (and `native` only if an `app.json` changed, which it should not).
- [ ] **Step 2:** Run the reviewer agent of the access area (`.claude/agents/reviewer-access.md`) and fix what it finds.
- [ ] **Step 3:** Cross-review with the skill `cross-review-tricigo` (Codex reviews the commits), at most two rounds; paste its `Cross-review:` line into the PR. No rebase after the review.
- [ ] **Step 4:** PR with the template, in Portuguese for the body and the English section headings (`reference_pr_gate_template`), including `Workflow edit: .github/workflows/store-release.yml new manual workflow that publishes to the stores behind the stores environment` and `Workflow edit: .github/workflows/ci.yml runs the release script tests`.
- [ ] **Step 5:** Merge only with Eduardo's OK for this PR. Then Eduardo does the one-time setup, and the first run is `check` from master.

---

## Verification commands for the reviewer

Commands that run today, before any code exists, to check the plan's premises:

```bash
# The voseo guard already reads every .txt under apps/{client,driver}/store-metadata/es
sed -n '331,334p' packages/utils/src/__tests__/copyTuteo.test.ts

# The pinned actions and eas-cli version the new workflow reuses
grep -E "uses: (pnpm|expo)/|eas-version" .github/workflows/eas-build.yml

# The App Store app ids and the Play package names the scripts read
node -e "for (const a of ['client','driver']) { const e=require('./apps/'+a+'/eas.json').submit.production.ios; const x=require('./apps/'+a+'/app.json').expo; console.log(a, e.ascAppId, x.android.package, x.version) }"

# Today .github/workflows/ is in the access area and scripts/release/ is not (Task 9 adds it)
printf '.github/workflows/store-release.yml\0scripts/release/app-store.mjs\0' | node scripts/review-areas.mjs --stdin

# Node 22+ runs node:test with a quoted glob (the test:release script relies on it)
node --version

# The release flow the workflow follows (bump merged only after both stores publish)
grep -E "Publicar una versión en las tiendas" CLAUDE.md
```
