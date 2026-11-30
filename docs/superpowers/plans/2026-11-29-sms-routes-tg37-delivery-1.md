# SMS routes by number, delivery 1: one sender for every SMS (TG-37) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every SMS (login codes, ride notices, SOS, campaigns) goes through one sender, `_shared/sms.ts`, that picks an ordered list of providers per number from a table in `platform_config` and moves to the next provider when one does not accept the message. In this delivery D7 is the only provider, so production behaves exactly as today.

**Architecture:** `_shared/sms.ts` holds a provider registry (only `d7` here, wrapping `_shared/d7.ts` unchanged), a parser for the route table `platform_config.sms_routes`, the longest-prefix lookup and the send loop. `send-sms-otp`, `send-sms` and `send-bulk-sms` call `sendSms()` instead of `sendSmsViaD7()`. A guard test keeps every other file from importing `d7.ts` directly, so delivery 2 (the second provider) cannot be bypassed.

**Tech Stack:** Deno Edge Functions tested with vitest (`packages/api/vitest.config.ts` already includes `supabase/functions/_shared/**/*.test.ts`, `send-sms-otp/*.test.ts` and `send-sms/*.test.ts`).

Jira: TG-37 (description rewritten on 2026-11-29). Follow-ups: delivery 2 (second provider) and delivery 3 (move to the next provider on a failed DLR and on a resend).

---

## What was measured (2026-11-29, prod, read-only)

- **D7 accepts every send to `+536` and fails it later.** In the last 72 h, 161 sends to 45 `+536` numbers. All got a `request_id` (they are in `sms_deliveries`, which only stores accepted sends), none was delivered and 1 of the 45 numbers logged in. The `un_delivered` DLR comes about 10 s after the send (median 10.0 s, p90 13.1 s, 223 DLRs in 5 days).
- **The out-of-credit outage of 25-11 looked the same:** accepted at send time, then `insufficient_credit` DLRs (CLAUDE.md, "Vigilantes de SMS").
- **The rest delivers:** 1,203 sends to 870 other numbers in 72 h, 1,183 delivered, 785 of those numbers logged in.

So a move to the next provider that only reacts to a synchronous rejection does not fix TG-37 by itself. It is still the first piece: delivery 2 routes `+536` to the new provider first, and delivery 3 adds the moves on a failed DLR and on a resend. Both build on the sender of this plan.

## Decisions

- **No behaviour change in this delivery.** The registry has only `d7`. Without an `sms_routes` row, with an unreadable one or with a malformed one, every number resolves to `['d7']`. The existing handler tests mock `../_shared/d7.ts`; `sms.ts` imports the same module (`./d7.ts`), so those tests keep intercepting the real call and pass unchanged. That is the proof that the three functions still send what they sent.
- **The route table** is `platform_config.sms_routes`, a JSON object: `{ "default": ["d7"], "+536": ["d7"] }`.
  - Keys are `default` or `+` followed by **1 to 6 digits**, and the longest prefix that matches the number wins. **No route for a single number:** `platform_config` is readable with the publishable key for every key that `platform_config_is_secret` (00517) does not classify as secret, and `sms_routes` is not one, so a full number in the table would be public (plan review round 1, B1). Six digits after the `+` reach `+5363`/`+5364` and finer blocks of 10,000 numbers, never one person. A test with one phone in delivery 2 needs storage that is not public; that is decided there.
  - The panel stores values as text (CLAUDE.md, "Vigilantes de SMS": "El panel los guarda como texto"), so a JSON string is parsed too.
  - Provider names that are not registered are dropped; an entry left empty is ignored. Delivery 2 can then put the new provider's name in the table before or after its deploy without breaking anything. The warning says **how many** keys and names were dropped, never which: they are free text from the panel (round 1, R1).
  - A table that cannot be read or parsed means `['d7']`, logged with a warning. A broken table must not stop logins (same rule as `sms_otp_paused`).
  - **The read has a limit of 1.5 s** (`ROUTES_READ_TIMEOUT_MS`). Past it the query is aborted and the number goes to `['d7']`. Without the limit, a `platform_config` read that hangs would hold the login code, the SOS and the campaign before any provider is called (round 1, B2).
  - No migration here: with no row, the default is `['d7']`. Delivery 2 seeds the row and adds it to the panel's `KNOWN_KEYS`.
- **The send loop** tries the providers of the chain in order and stops at the first that accepts. A provider that answers `ok: false` or throws counts as "did not accept" and the next one gets the **same message object** (same text, same `code`). There is never a new code per provider and never two providers at once.
  - A provider without its secret still gets its turn and fails fast with its own "not configured" error (D7 already does that). This keeps today's D7 path byte for byte, and in delivery 2 a missing secret of the new provider simply falls through to the next one.
  - `send-sms-otp` keeps its early 503 "SMS service not configured" check, now as "no provider of this number's chain is configured", before it stores a code.
  - When no provider accepts, the result keeps the last attempt's `requestId`: D7 can return one with a rejection, and `send-sms` writes it to `sms_log.twilio_sid` today (round 1, R2).
- **`SmsMessage.code`** carries the login code next to the text. D7 ignores it. A verification API in delivery 2 (Prelude takes `options.custom_code`) can send the same code.
- **Responses do not change.** `send-sms-otp` keeps answering `provider: 'd7'` (the demo branch answers the same body on purpose, so the demo cannot be told apart). Delivery 2 decides what that field says.
- **Logs** name the provider and never the phone number.

## Acceptance

- Every test that exists today in `_shared/d7.test.ts`, `send-sms-otp/index.test.ts`, `send-sms/index.test.ts` and `process-sms-dlr` passes unchanged.
- The new unit tests of `sms.ts` pass, and the guard fails if any function other than `_shared/sms.ts` imports `_shared/d7.ts`.
- After the deploy, a login code to a `+535` phone still arrives and its `sms_deliveries` row says `provider = 'd7'`.

## Risks

- **The table is read on every login code** (one more `platform_config` read, the same kind as the `sms_otp_paused` read). A failing read falls back to D7, and a slow one adds at most 1.5 s before it does.
- **A provider that hangs holds the next one.** D7's `fetch` in `_shared/d7.ts` has no time limit today, and this delivery does not add one (it would change D7's path). Delivery 2 must give each provider's send its own limit before a second provider is registered, or a hanging first provider keeps the second from being tried.
- **A provider that throws after it sent** (a timeout after D7 accepted) would make the next provider send the same code again. Only with two providers (delivery 2); the same code twice is harmless and costs one more SMS.
- **Logging `result.attempts` in `send-sms-otp`** prints the providers' error objects. D7's `errors` payload is what `[d7] send:` already logs today, so it adds no new personal data; it must stay without the phone number.

## Verification commands for the reviewer

Run from the repository root of this branch:

```bash
# 1. The current SMS suites pass (baseline: 4 files, 71 tests on 2026-11-29).
cd packages/api && npx vitest run ../../supabase/functions/_shared/d7.test.ts ../../supabase/functions/send-sms-otp/index.test.ts ../../supabase/functions/send-sms/index.test.ts ../../supabase/functions/process-sms-dlr; cd ../..

# 2. Who imports the D7 sender today (the guard of Task 3 must end with only _shared/sms.ts).
git grep -n -E "from '(\.\./_shared/|\./)d7\.ts'" -- supabase/functions

# 3. The handler tests mock the same module sms.ts will import, so they keep seeing the real D7 call.
git grep -n "vi.mock('../_shared/d7.ts'" -- supabase/functions

# 4. The two places send-sms-otp changes: the configured check and the send call.
grep -n -E "D7_API_TOKEN|sendSmsViaD7|SMS service not configured|D7 send failed" supabase/functions/send-sms-otp/index.ts

# 5. The fake database of the send-sms-otp test already answers platform_config reads (select/eq/maybeSingle),
#    so a sms_routes row can be seeded the way the pause switch is.
grep -n -E "platform_config|maybeSingle|const pause" supabase/functions/send-sms-otp/index.test.ts

# 6. vitest already runs supabase/functions/_shared/**/*.test.ts, so sms.test.ts needs no config change.
grep -n "_shared/\*\*" packages/api/vitest.config.ts

# 7. Why the table has no per-number keys: which platform_config keys are hidden from the publishable key.
grep -n -A3 "p_key ~" supabase/migrations/00517_platform_config_hide_secrets_from_anon.sql

# 8. supabase-js has abortSignal on the query builder (the read limit aborts the query with it).
grep -n "abortSignal" node_modules/@supabase/postgrest-js/dist/index.d.mts
```

## Out of scope (later deliveries of TG-37)

- Delivery 2: the second provider (adapter, secret, DLR webhook with raw status, balance and health watchdog), the `sms_routes` seed and panel entry, `+536` out of `sms_login_watch_exclude_prefixes`, and lowering `sms_balance_alert_usd` when D7 becomes the backup.
- Also for delivery 2, from the zone reviews of the code (P3):
  - The 6-digit rule only applies when the function reads the table. Nothing stops a super_admin from saving a full number in `platform_config.sms_routes`, and that row is served to the publishable key. When the key enters the panel's `KNOWN_KEYS`, refuse on save any key that is not `default` or `^\+\d{1,6}$` (in the panel, or with a check in the database).
  - A D7 network error can come after D7 took the message; with two providers the next one would text the same code again. Decide it together with the per-provider time limit.
- Delivery 3: on a failed final DLR of a code that is still valid and unused, resend that code through the next provider (once per code and provider); on a resend asked by the person, use the next provider.

## Files

- Create: `supabase/functions/_shared/sms.ts`: registry, route table parser, lookup, send loop.
- Create: `supabase/functions/_shared/sms.test.ts`: unit tests, plus the guard that only `sms.ts` imports `d7.ts`.
- Modify: `supabase/functions/send-sms-otp/index.ts`: `sendSms()` and the configured-chain check.
- Modify: `supabase/functions/send-sms-otp/index.test.ts`: two characterization tests (not-configured 503, malformed table still sends).
- Modify: `supabase/functions/send-sms/index.ts`: `sendSms()`.
- Modify: `supabase/functions/send-bulk-sms/index.ts`: `sendSms()`, with the table read once per call.
- Modify: `supabase/functions/_shared/d7.ts`: header comment only (callers go through `sms.ts`).
- Modify: `CLAUDE.md`: a short section on `sms.ts` and the route table.

---

### Task 1: The route table (parse and lookup)

**Files:**
- Create: `supabase/functions/_shared/sms.ts`
- Create: `supabase/functions/_shared/sms.test.ts`

- [ ] **Step 1: Write the failing tests**

Create `supabase/functions/_shared/sms.test.ts`:

```ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAIN, parseSmsRoutes, resolveSmsChain } from './sms.ts';

const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./d7.ts', () => d7);

const env: Record<string, string> = {};
beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const KNOWN = ['d7', 'other'];

describe('parseSmsRoutes', () => {
  it('reads an object of prefix -> ordered provider names', () => {
    expect(parseSmsRoutes({ default: ['d7', 'other'], '+536': ['other', 'd7'] }, KNOWN)).toEqual({
      routes: { default: ['d7', 'other'], '+536': ['other', 'd7'] },
      ignored: 0,
    });
  });

  it('reads the same table stored as text, as the panel saves it', () => {
    expect(parseSmsRoutes('{"default":["d7"],"+536":["other"]}', KNOWN)?.routes).toEqual({
      default: ['d7'],
      '+536': ['other'],
    });
  });

  it.each([['{not json'], [['d7']], [42], [null], [true]])('is null for %j', (value) => {
    expect(parseSmsRoutes(value, KNOWN)).toBeNull();
  });

  it('drops providers that are not registered and an entry left empty', () => {
    expect(parseSmsRoutes({ default: ['d7', 'mesagio'], '+536': ['mesagio'] }, KNOWN)).toEqual({
      routes: { default: ['d7'] },
      ignored: 2,
    });
  });

  it('keeps the first of a repeated name', () => {
    expect(parseSmsRoutes({ default: ['other', 'd7', 'other'] }, KNOWN)?.routes).toEqual({ default: ['other', 'd7'] });
  });

  it.each([['536'], ['+53a'], [''], ['+']])('ignores the key %j', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  // platform_config is readable with the publishable key (00517): a full number would be public.
  it.each([['+5363123456'], ['+1202555']])('refuses %j, longer than 6 digits', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  it('takes a prefix of exactly 6 digits', () => {
    expect(parseSmsRoutes({ '+536312': ['other'] }, KNOWN)?.routes).toEqual({ '+536312': ['other'] });
  });

  it('ignores an entry that is not a list', () => {
    expect(parseSmsRoutes({ default: 'd7' }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });
});

describe('resolveSmsChain', () => {
  const routes = { default: ['d7', 'other'], '+536': ['other', 'd7'], '+5363': ['d7'] };

  it('is D7 alone with no table', () => {
    expect(resolveSmsChain(null, '+5363123456')).toEqual(['d7']);
    expect(DEFAULT_CHAIN).toEqual(['d7']);
  });

  it('takes the longest prefix that matches', () => {
    expect(resolveSmsChain(routes, '+5364123456')).toEqual(['other', 'd7']);
    expect(resolveSmsChain(routes, '+5363123456')).toEqual(['d7']);
  });

  it('takes the default when no prefix matches', () => {
    expect(resolveSmsChain(routes, '+5355512345')).toEqual(['d7', 'other']);
  });

  it('is D7 alone when nothing matches and there is no default', () => {
    expect(resolveSmsChain({ '+536': ['other'] }, '+5355512345')).toEqual(['d7']);
  });

  it('returns a copy', () => {
    const chain = resolveSmsChain(routes, '+5355512345');
    chain.push('x');
    expect(routes.default).toEqual(['d7', 'other']);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts`
Expected: FAIL, `Failed to load url ./sms.ts` (the module does not exist).

- [ ] **Step 3: Write the parser and the lookup**

Create `supabase/functions/_shared/sms.ts` with this first part:

```ts
// ============================================================
// One sender for every SMS (TG-37). It picks the providers for each
// number from the route table and moves to the next one when a provider
// does not accept the message.
//
// The route table is platform_config.sms_routes, edited from the panel:
//   { "default": ["d7"], "+536": ["d7"] }
// Keys are "default" or "+" and 1 to 6 digits; the longest prefix that
// matches the number wins. No key for one number: platform_config is
// readable with the publishable key (00517), so a full number there would
// be public. Each value is the ordered list of providers to try. Names
// that are not in SMS_PROVIDERS are dropped (the log says how many, not
// which), an entry left empty is ignored, and a table that cannot be read
// in ROUTES_READ_TIMEOUT_MS or parsed means DEFAULT_CHAIN: a broken table
// must not stop logins.
//
// Delivery 1 registers D7 only, so every SMS goes to D7 as before.
// Delivery 2 adds the second provider; delivery 3 moves to the next
// provider on a failed DLR and on a resend.
// ============================================================
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.108.2';
import { sendSmsViaD7 } from './d7.ts';

export const SMS_ROUTES_KEY = 'sms_routes';
export const DEFAULT_CHAIN: readonly string[] = ['d7'];

/** 'default' or '+<digits>' -> provider names, in the order they are tried. */
export type SmsRoutes = Record<string, string[]>;

/** At most 6 digits: a block of numbers, never one person (the table is public, see above). */
const PREFIX_RE = /^\+\d{1,6}$/;

/**
 * Parses the route table. Accepts the object or its JSON text. Null when it is not an object.
 * `ignored` counts what was dropped (bad keys and unknown provider names), for the log.
 */
export function parseSmsRoutes(
  value: unknown,
  known: readonly string[],
): { routes: SmsRoutes; ignored: number } | null {
  let table = value;
  if (typeof table === 'string') {
    try {
      table = JSON.parse(table);
    } catch {
      return null;
    }
  }
  if (!table || typeof table !== 'object' || Array.isArray(table)) return null;

  const routes: SmsRoutes = {};
  let ignored = 0;
  for (const [key, list] of Object.entries(table as Record<string, unknown>)) {
    if ((key !== 'default' && !PREFIX_RE.test(key)) || !Array.isArray(list)) {
      ignored += 1;
      continue;
    }
    const names: string[] = [];
    for (const name of list) {
      if (typeof name === 'string' && known.includes(name)) {
        if (!names.includes(name)) names.push(name);
      } else {
        ignored += 1;
      }
    }
    if (names.length > 0) routes[key] = names;
  }
  return { routes, ignored };
}

/** The providers to try for `phone`, in order: the longest matching prefix, else the default, else DEFAULT_CHAIN. */
export function resolveSmsChain(routes: SmsRoutes | null, phone: string): string[] {
  if (routes) {
    let best: string | null = null;
    for (const key of Object.keys(routes)) {
      if (key === 'default' || !phone.startsWith(key)) continue;
      if (best === null || key.length > best.length) best = key;
    }
    const list = best !== null ? routes[best] : routes.default;
    if (list && list.length > 0) return [...list];
  }
  return [...DEFAULT_CHAIN];
}
```

- [ ] **Step 4: Run the tests**

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts`
Expected: PASS (the `import { sendSmsViaD7 }` is unused for now; vitest does not care).

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/sms.ts supabase/functions/_shared/sms.test.ts
git commit -m "feat(sms): route table for SMS providers by number prefix (TG-37)"
```

### Task 2: Providers, reading the table and the send loop

**Files:**
- Modify: `supabase/functions/_shared/sms.ts`
- Modify: `supabase/functions/_shared/sms.test.ts`

- [ ] **Step 1: Write the failing tests**

Change the import line of `sms.test.ts` to:

```ts
import {
  DEFAULT_CHAIN,
  ROUTES_READ_TIMEOUT_MS,
  d7Provider,
  loadSmsRoutes,
  parseSmsRoutes,
  resolveSmsChain,
  sendSms,
  smsChainFor,
  type SmsMessage,
  type SmsProvider,
  type SmsProviderResult,
} from './sms.ts';
```

and append:

```ts
/** A provider that answers `results` in order (an Error is thrown), then accepts. */
function fakeProvider(name: string, results: Array<Partial<SmsProviderResult> | Error> = []) {
  const calls: SmsMessage[] = [];
  const provider: SmsProvider = {
    name,
    configured: () => true,
    send: async (message) => {
      calls.push(message);
      const next = results.shift() ?? { ok: true, status: 200, requestId: `${name}-1` };
      if (next instanceof Error) throw next;
      return { ok: false, status: 0, ...next };
    },
  };
  return Object.assign(provider, { calls });
}

/** A fake service client that answers the platform_config read with `answer` ('hang' never answers). */
function fakeDb(answer: { data?: unknown; error?: unknown } | Error | 'hang') {
  const reads: string[] = [];
  const signals: AbortSignal[] = [];
  const db = {
    from: (table: string) => {
      reads.push(table);
      const q = {
        select: () => q,
        eq: () => q,
        abortSignal: (signal: AbortSignal) => {
          signals.push(signal);
          return q;
        },
        maybeSingle: () => {
          if (answer === 'hang') return new Promise(() => {});
          if (answer instanceof Error) return Promise.reject(answer);
          return Promise.resolve({ data: answer.data ?? null, error: answer.error ?? null });
        },
      };
      return q;
    },
  };
  return Object.assign(db, { reads, signals });
}

const MESSAGE: SmsMessage = { phone: '+5363123456', body: 'Tu código TriciGo es 482915.', code: '482915', eventType: 'otp' };

describe('loadSmsRoutes', () => {
  it('reads platform_config.sms_routes', async () => {
    const db = fakeDb({ data: { value: { '+536': ['d7'] } } });
    expect(await loadSmsRoutes(db as never)).toEqual({ '+536': ['d7'] });
    expect(db.reads).toEqual(['platform_config']);
  });

  it('is null with no row, a read error, a client that throws or a table that is not one', async () => {
    expect(await loadSmsRoutes(fakeDb({ data: null }) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb({ error: { message: 'boom' } }) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb(new Error('network')) as never)).toBeNull();
    expect(await loadSmsRoutes(fakeDb({ data: { value: '{oops' } }) as never)).toBeNull();
    expect(await loadSmsRoutes(undefined)).toBeNull();
  });

  it('drops a provider that is not registered (only d7 is, in delivery 1)', async () => {
    expect(await loadSmsRoutes(fakeDb({ data: { value: { '+536': ['messaggio', 'd7'] } } }) as never)).toEqual({
      '+536': ['d7'],
    });
  });

  it('says how many entries it dropped, never which (they can be phone numbers)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await loadSmsRoutes(fakeDb({ data: { value: { '+12025550199': ['future-provider', 'd7'], '+536': ['x9'] } } }) as never);
    const logged = warn.mock.calls.flat().map(String).join(' ');
    expect(logged).toContain('2');
    expect(logged).not.toContain('12025550199');
    expect(logged).not.toContain('future-provider');
    expect(logged).not.toContain('x9');
  });

  describe('a read that does not answer', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('gives up after ROUTES_READ_TIMEOUT_MS, aborts the query and returns null', async () => {
      const db = fakeDb('hang');
      const read = loadSmsRoutes(db as never);
      await vi.advanceTimersByTimeAsync(ROUTES_READ_TIMEOUT_MS);
      expect(await read).toBeNull();
      expect(db.signals[0].aborted).toBe(true);
    });

    it('lets the SMS go out through D7 once the limit passes', async () => {
      d7.sendSmsViaD7.mockReset();
      d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
      const sent = sendSms(MESSAGE, { db: fakeDb('hang') as never });
      await vi.advanceTimersByTimeAsync(ROUTES_READ_TIMEOUT_MS);
      expect(await sent).toMatchObject({ ok: true, provider: 'd7' });
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
    });
  });
});

describe('sendSms', () => {
  it('stops at the first provider that accepts', async () => {
    const a = fakeProvider('a');
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'a', requestId: 'a-1' });
    expect(b.calls).toEqual([]);
    expect(res.attempts).toEqual([{ provider: 'a', ok: true, status: 200, requestId: 'a-1' }]);
  });

  it('gives the next provider the same message when one does not accept', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 400, error: 'rejected' }]);
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'b', requestId: 'b-1' });
    expect(b.calls).toEqual([MESSAGE]);
    expect(b.calls[0].code).toBe(a.calls[0].code);
    expect(res.attempts).toEqual([
      { provider: 'a', ok: false, status: 400, error: 'rejected' },
      { provider: 'b', ok: true, status: 200, requestId: 'b-1' },
    ]);
  });

  it('counts a provider that throws as one that did not accept', async () => {
    const a = fakeProvider('a', [new Error('socket hang up')]);
    const b = fakeProvider('b');
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: true, provider: 'b' });
    expect(res.attempts[0]).toEqual({ provider: 'a', ok: false, status: 0, error: 'socket hang up' });
  });

  it('fails with the last error when no provider accepts', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 400, error: 'first' }]);
    const b = fakeProvider('b', [{ ok: false, status: 502, error: 'second' }]);
    const res = await sendSms(MESSAGE, { chain: [a, b] });
    expect(res).toMatchObject({ ok: false, status: 502, error: 'second' });
    expect(res.provider).toBeUndefined();
    expect(res.attempts.map((x) => x.provider)).toEqual(['a', 'b']);
  });

  it('keeps the request id of the last rejected attempt (send-sms logs it)', async () => {
    const a = fakeProvider('a', [{ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' }]);
    const res = await sendSms(MESSAGE, { chain: [a] });
    expect(res).toMatchObject({ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' });
    expect(res.attempts).toEqual([{ provider: 'a', ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' }]);
  });

  it('fails without sending when the chain is empty', async () => {
    const res = await sendSms(MESSAGE, { chain: [] });
    expect(res).toEqual({ ok: false, status: 0, error: 'sms_not_configured', attempts: [] });
  });

  it('reads the table once from db when it gets no chain or routes', async () => {
    const db = fakeDb({ data: { value: { default: ['b', 'a'] } } });
    const a = fakeProvider('a');
    const b = fakeProvider('b', [{ ok: false, status: 400 }]);
    const res = await sendSms(MESSAGE, { db: db as never, providers: { a, b } });
    expect(db.reads).toEqual(['platform_config']);
    expect(res.provider).toBe('a');
    expect(b.calls).toHaveLength(1);
  });

  it('uses routes it is given without reading the table', async () => {
    const db = fakeDb({ data: { value: { default: ['b'] } } });
    const a = fakeProvider('a');
    const res = await sendSms(MESSAGE, { db: db as never, routes: { default: ['a'] }, providers: { a } });
    expect(db.reads).toEqual([]);
    expect(res.provider).toBe('a');
  });
});

describe('smsChainFor', () => {
  it('maps the names of the chain to registered providers, in order', async () => {
    const a = fakeProvider('a');
    const b = fakeProvider('b');
    const chain = await smsChainFor('+5363123456', { routes: { '+536': ['b', 'a'] }, providers: { a, b } });
    expect(chain.map((p) => p.name)).toEqual(['b', 'a']);
  });

  it('is D7 alone with the real registry and no table', async () => {
    const chain = await smsChainFor('+5363123456', { routes: null });
    expect(chain).toEqual([d7Provider]);
  });
});

describe('d7Provider', () => {
  beforeEach(() => {
    d7.sendSmsViaD7.mockReset();
    d7.sendSmsViaD7.mockResolvedValue({ ok: true, status: 200, requestId: 'req-1' });
  });

  it('passes the phone, the text and the options D7 took before', async () => {
    const db = {} as never;
    await d7Provider.send({ phone: '+5355512345', body: 'hola', eventType: 'fleet_invite' }, db);
    expect(d7.sendSmsViaD7).toHaveBeenCalledWith('+5355512345', 'hola', { tracker: db, eventType: 'fleet_invite' });
  });

  it('passes the data coding only when the caller chose one', async () => {
    await d7Provider.send({ phone: '+5355512345', body: 'hola', dataCoding: 'text' });
    expect(d7.sendSmsViaD7.mock.calls[0][2]).toEqual({ tracker: undefined, eventType: undefined, dataCoding: 'text' });
  });

  it('is configured when D7_API_TOKEN is set', () => {
    delete env.D7_API_TOKEN;
    expect(d7Provider.configured()).toBe(false);
    env.D7_API_TOKEN = 'd7-test';
    expect(d7Provider.configured()).toBe(true);
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts`
Expected: FAIL, `d7Provider` / `loadSmsRoutes` / `sendSms` / `smsChainFor` are not exported.

- [ ] **Step 3: Write the providers, the reader and the loop**

Append to `supabase/functions/_shared/sms.ts`:

```ts
export interface SmsMessage {
  phone: string;
  body: string;
  /** The login code inside `body`, for a provider that takes the code itself (a verification API). */
  code?: string;
  eventType?: string;
  /** D7 only. Unset means unicode (UCS-2), see _shared/d7.ts. */
  dataCoding?: 'text' | 'unicode';
}

/** `ok` means the provider ACCEPTED the message; delivery comes later in a DLR. */
export interface SmsProviderResult {
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
}

export interface SmsProvider {
  name: string;
  /** False when its secrets are missing. send() then fails fast with its own error. */
  configured(): boolean;
  /** `db` is the service-role client the provider records sms_deliveries with. */
  send(message: SmsMessage, db?: SupabaseClient): Promise<SmsProviderResult>;
}

export interface SmsAttempt {
  provider: string;
  ok: boolean;
  status: number;
  requestId?: string;
  error?: unknown;
}

export interface SmsSendResult extends SmsProviderResult {
  /** The provider that accepted the message, when one did. */
  provider?: string;
  /** One entry per provider tried, in order. */
  attempts: SmsAttempt[];
}

/** D7 Networks, through _shared/d7.ts unchanged (it records sms_deliveries itself). */
export const d7Provider: SmsProvider = {
  name: 'd7',
  configured: () => !!Deno.env.get('D7_API_TOKEN'),
  send: (message, db) =>
    sendSmsViaD7(message.phone, message.body, {
      tracker: db,
      eventType: message.eventType,
      ...(message.dataCoding ? { dataCoding: message.dataCoding } : {}),
    }),
};

export const SMS_PROVIDERS: Readonly<Record<string, SmsProvider>> = { d7: d7Provider };

/** How long the route table read may take before every number goes to DEFAULT_CHAIN. */
export const ROUTES_READ_TIMEOUT_MS = 1500;

/**
 * The route table, or null (DEFAULT_CHAIN for every number) when it is missing, unreadable,
 * slower than `timeoutMs` (the query is aborted) or not a table.
 */
export async function loadSmsRoutes(
  db: SupabaseClient | undefined,
  known: readonly string[] = Object.keys(SMS_PROVIDERS),
  timeoutMs: number = ROUTES_READ_TIMEOUT_MS,
): Promise<SmsRoutes | null> {
  if (!db) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = db
      .from('platform_config')
      .select('value')
      .eq('key', SMS_ROUTES_KEY)
      .abortSignal(controller.signal)
      .maybeSingle();
    const late = new Promise<'late'>((resolve) => {
      timer = setTimeout(() => resolve('late'), timeoutMs);
    });
    const answer = await Promise.race([read, late]);
    if (answer === 'late') {
      controller.abort();
      console.warn(`[sms] sms_routes took more than ${timeoutMs} ms to read, using the default`);
      return null;
    }
    const { data, error } = answer;
    if (error) {
      console.warn('[sms] could not read sms_routes, using the default:', (error as { message?: string }).message);
      return null;
    }
    if (!data) return null;
    const parsed = parseSmsRoutes((data as { value?: unknown }).value, known);
    if (!parsed) {
      console.warn('[sms] sms_routes is not a table, using the default');
      return null;
    }
    // A count only: the keys and names are free text from the panel.
    if (parsed.ignored > 0) console.warn(`[sms] sms_routes: dropped ${parsed.ignored} invalid entries`);
    return parsed.routes;
  } catch (e) {
    console.warn('[sms] could not read sms_routes, using the default:', e instanceof Error ? e.message : String(e));
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export interface SmsChainOptions {
  /** Service-role client: reads sms_routes, and the providers record sms_deliveries with it. */
  db?: SupabaseClient;
  /** A table already read (a bulk send reads it once). null means no table. Unset: read it from db. */
  routes?: SmsRoutes | null;
  /** The registry. Tests pass their own. */
  providers?: Readonly<Record<string, SmsProvider>>;
}

/** The providers that will be tried for `phone`, in order. */
export async function smsChainFor(phone: string, opts: SmsChainOptions = {}): Promise<SmsProvider[]> {
  const registry = opts.providers ?? SMS_PROVIDERS;
  const routes = opts.routes !== undefined ? opts.routes : await loadSmsRoutes(opts.db, Object.keys(registry));
  return resolveSmsChain(routes, phone)
    .map((name) => registry[name])
    .filter((p): p is SmsProvider => p !== undefined);
}

/**
 * Sends one SMS. Tries the providers of the chain in order and stops at the first that accepts.
 * The next provider gets the same message (same text, same code): never a new code per provider,
 * never two providers at once. A provider that throws counts as one that did not accept.
 */
export async function sendSms(
  message: SmsMessage,
  opts: SmsChainOptions & { chain?: SmsProvider[] } = {},
): Promise<SmsSendResult> {
  const chain = opts.chain ?? (await smsChainFor(message.phone, opts));
  const attempts: SmsAttempt[] = [];
  if (chain.length === 0) {
    console.error('[sms] no SMS provider for this number');
    return { ok: false, status: 0, error: 'sms_not_configured', attempts };
  }
  let last: SmsProviderResult = { ok: false, status: 0, error: 'sms_not_configured' };
  for (const [i, provider] of chain.entries()) {
    try {
      last = await provider.send(message, opts.db);
    } catch (e) {
      last = { ok: false, status: 0, error: e instanceof Error ? e.message : String(e) };
    }
    attempts.push({
      provider: provider.name,
      ok: last.ok,
      status: last.status,
      ...(last.requestId !== undefined ? { requestId: last.requestId } : {}),
      ...(last.ok ? {} : { error: last.error }),
    });
    if (last.ok) return { ...last, provider: provider.name, attempts };
    const next = chain[i + 1];
    if (next) console.warn(`[sms] ${provider.name} did not accept the message, trying ${next.name}`);
  }
  // The last attempt's requestId stays: D7 can return one with a rejection, and send-sms logs it.
  return { ok: false, status: last.status, requestId: last.requestId, error: last.error, attempts };
}
```

- [ ] **Step 4: Run the tests**

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add supabase/functions/_shared/sms.ts supabase/functions/_shared/sms.test.ts
git commit -m "feat(sms): send loop that moves to the next provider when one does not accept (TG-37)"
```

### Task 3: The three functions send through `sms.ts`

**Files:**
- Modify: `supabase/functions/_shared/sms.test.ts` (guard)
- Modify: `supabase/functions/send-sms-otp/index.ts`
- Modify: `supabase/functions/send-sms-otp/index.test.ts`
- Modify: `supabase/functions/send-sms/index.ts`
- Modify: `supabase/functions/send-bulk-sms/index.ts`
- Modify: `supabase/functions/_shared/d7.ts` (comment)

- [ ] **Step 1: Write the failing guard**

Add at the top of `sms.test.ts`:

```ts
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
```

and append:

```ts
describe('only sms.ts talks to D7', () => {
  const functionsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const sources = (dir: string): string[] =>
    readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const path = join(dir, e.name);
      if (e.isDirectory()) return sources(path);
      return e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') ? [path] : [];
    });

  it('no function imports _shared/d7.ts but _shared/sms.ts', () => {
    const importers = sources(functionsDir)
      .filter((file) => /from\s+['"](?:\.\.\/_shared\/|\.\/)d7\.ts['"]/.test(readFileSync(file, 'utf8')))
      .map((file) => relative(functionsDir, file).replaceAll('\\', '/'));
    expect(importers).toEqual(['_shared/sms.ts']);
  });
});
```

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts -t "only sms.ts"`
Expected: FAIL, the list also has `send-bulk-sms/index.ts`, `send-sms-otp/index.ts` and `send-sms/index.ts`.

- [ ] **Step 2: Write the characterization tests of `send-sms-otp` and `send-sms`**

They pass before and after the change; they pin the paths the change touches.

The fake database of `send-sms-otp/index.test.ts` has no `abortSignal`, which `loadSmsRoutes` calls: without it the read throws, falls back to D7 and the table tests below would pass without ever reading the row. In its `const q: Record<string, unknown> = {` object, after `single: () => { single = 'one'; return q; },`, add:

```ts
      abortSignal: () => q,
```

Append to `supabase/functions/send-sms-otp/index.test.ts`:

```ts
describe('send-sms-otp provider chain (_shared/sms.ts)', () => {
  it('answers 503 and gives every token back when no provider of the chain is configured', async () => {
    const token = env.D7_API_TOKEN;
    delete env.D7_API_TOKEN;
    try {
      const res = await send();
      expect(res.status).toBe(503);
      expect(await res.json()).toEqual({ error: 'SMS service not configured' });
      expect(d7.sendSmsViaD7).not.toHaveBeenCalled();
      expect(db.inserted).toEqual([]);
      expect(limiter.counts.get(PHONE_KEY)).toBe(0);
      expect(limiter.counts.get(DAY_KEY)).toBe(0);
      expect(limiter.counts.get(IP_KEY)).toBe(0);
    } finally {
      env.D7_API_TOKEN = token;
    }
  });

  it.each([['{oops'], [{ '+535': ['messaggio'] }], [['d7']]])(
    'still sends the code through D7 when sms_routes is %j',
    async (value) => {
      db.tables.platform_config.push({ key: 'sms_routes', value });
      const res = await send();
      expect(res.status).toBe(200);
      expect(d7.sendSmsViaD7).toHaveBeenCalledTimes(1);
      expect(smsText()).toContain(String(db.inserted[0]?.code));
    },
  );
});
```

Append to `supabase/functions/send-sms/index.test.ts` (round 1, R2):

```ts
describe('send-sms audit log', () => {
  it('keeps the request id of a rejected send in sms_log.twilio_sid', async () => {
    d7.sendSmsViaD7.mockResolvedValue({ ok: false, status: 200, requestId: 'req-rejected', error: 'blocked' });
    const res = await send({});
    expect(await res.json()).toEqual({ success: false, error: 'SMS provider failed' });
    expect(db.logged).toHaveLength(1);
    expect(db.logged[0]).toMatchObject({ twilio_sid: 'req-rejected', status: 'failed' });
  });
});
```

Run: `cd packages/api && npx vitest run ../../supabase/functions/send-sms-otp/index.test.ts ../../supabase/functions/send-sms/index.test.ts`
Expected: PASS (they describe today's behaviour). If the first one fails on a `limiter.counts` key, read how the existing tests in this file check a give-back and use the same helper; do not change what it asserts.

- [ ] **Step 3: Move `send-sms-otp` to `sendSms`**

In `supabase/functions/send-sms-otp/index.ts`:

Replace the import

```ts
import { sendSmsViaD7 } from '../_shared/d7.ts';
```

with

```ts
import { sendSms, smsChainFor } from '../_shared/sms.ts';
```

Replace the block

```ts
    // ── All phones → D7 Networks SMS + otp_codes (sole provider) ──
    if (!Deno.env.get('D7_API_TOKEN')) {
      console.error('[send-sms-otp] D7_API_TOKEN not configured');
```

with

```ts
    // ── The providers for this number (_shared/sms.ts, platform_config.sms_routes) ──
    const smsChain = await smsChainFor(normalizedPhone, { db: supabase });
    if (!smsChain.some((p) => p.configured())) {
      console.error('[send-sms-otp] no SMS provider of this number is configured');
```

(the rest of that `if` block, the refund and the 503 body, stays as it is).

Replace

```ts
    const result = await sendSmsViaD7(
      normalizedPhone,
      `Tu código TriciGo es ${code}. Vence en 10 min. No lo compartas.`,
      { tracker: supabase, eventType: 'otp' },
    );

    if (!result.ok) {
      console.error('[send-sms-otp] D7 send failed:', JSON.stringify(result.error));
```

with

```ts
    const result = await sendSms(
      {
        phone: normalizedPhone,
        body: `Tu código TriciGo es ${code}. Vence en 10 min. No lo compartas.`,
        code,
        eventType: 'otp',
      },
      { db: supabase, chain: smsChain },
    );

    if (!result.ok) {
      console.error('[send-sms-otp] no SMS provider accepted the code:', JSON.stringify(result.attempts));
```

Update the two comments that say D7 is the sole provider: the one above `Deno.serve` ("D7 Networks is the SOLE OTP/SMS provider…") becomes "Every phone follows one flow: generate a 6-digit code, store it in otp_codes, and text it through _shared/sms.ts (the providers come from platform_config.sms_routes; D7 alone until TG-37 delivery 2). verify-otp validates against otp_codes (verify_cuba_otp RPC) for every phone." The comments that say "D7 does not send" in the expiry logic stay meaningful with "the provider"; change "D7" to "no provider" there.

- [ ] **Step 4: Move `send-sms` and `send-bulk-sms`**

`supabase/functions/send-sms/index.ts`: replace `import { sendSmsViaD7 } from '../_shared/d7.ts';` with `import { sendSms } from '../_shared/sms.ts';`, and the call with:

```ts
    // gsm7: true is the caller saying the text fits GSM-7 (see _shared/d7.ts). Anything else stays unicode.
    const result = await sendSms(
      {
        phone,
        body,
        eventType: event_type || 'unknown',
        ...(gsm7 === true ? { dataCoding: 'text' as const } : {}),
      },
      { db: supabase },
    );
```

Update its header comment: "internal-only SMS sender. Sends through _shared/sms.ts (D7 Networks only until TG-37 delivery 2)." The `sms_log.twilio_sid` comment stays: it stores the accepting provider's request id.

`supabase/functions/send-bulk-sms/index.ts`: replace the import with `import { loadSmsRoutes, sendSms } from '../_shared/sms.ts';`. Before the loop add `const routes = await loadSmsRoutes(supabase);` and replace the call with:

```ts
      const result = await sendSms(
        { phone: user.phone!, body: smsBody, eventType: 'bulk_campaign' },
        { db: supabase, routes },
      );
```

Header comment: "Sends an SMS to many users at once through _shared/sms.ts (the route table is read once per call)."

`supabase/functions/_shared/d7.ts`: in the header, after "D7 is TriciGo's SOLE SMS provider…", add: "Nothing calls this file directly but _shared/sms.ts, which picks the provider per number (TG-37); a guard in sms.test.ts keeps it that way."

- [ ] **Step 5: Run every SMS test**

Run: `cd packages/api && npx vitest run ../../supabase/functions/_shared/sms.test.ts ../../supabase/functions/_shared/d7.test.ts ../../supabase/functions/send-sms-otp/index.test.ts ../../supabase/functions/send-sms/index.test.ts ../../supabase/functions/process-sms-dlr`
Expected: PASS, with every test that existed before this plan unchanged.

- [ ] **Step 6: Prove the guard and the characterization tests bite**

- In `send-sms/index.ts`, temporarily add the line `import { sendSmsViaD7 } from '../_shared/d7.ts';` and run the guard: FAIL (`send-sms/index.ts` imports d7.ts). Remove the line. (No `git stash`: the stash is shared with other sessions.)
- In `send-sms-otp/index.ts`, temporarily change `!smsChain.some((p) => p.configured())` to `false`: the 503 test FAILS. Revert.

- [ ] **Step 7: Commit**

```bash
git add supabase/functions/send-sms-otp supabase/functions/send-sms/index.ts supabase/functions/send-bulk-sms/index.ts supabase/functions/_shared/d7.ts supabase/functions/_shared/sms.test.ts
git commit -m "refactor(sms): send-sms-otp, send-sms and send-bulk-sms send through _shared/sms.ts (TG-37)"
```

### Task 4: Type check, docs and the PR

- [ ] **Step 1: Type check the functions without Deno**

Deno is not installed on this PC, so `pnpm check:ef-types` runs in CI. Locally, check the three `index.ts` with `tsc` as CLAUDE.md describes ("Un `index.ts` entero también se puede chequear sin Deno"): a throwaway `tsconfig` in the scratchpad with `paths` mapping `https://esm.sh/@supabase/supabase-js@2.108.2` to `node_modules/@supabase/supabase-js`, `allowImportingTsExtensions`, `moduleResolution: bundler`, a `.d.ts` declaring `Deno` (`env.get`, `serve`) and `EdgeRuntime`, and the files in `files`. Run it first on master's files for a baseline, then on the branch. Expected: no new errors.

Run also: `pnpm check:ef-imports` (pinned imports).

- [ ] **Step 2: CLAUDE.md**

Add, after the section "Vigilantes de SMS: saldo agotado, saldo que se acaba y nadie que entra":

```markdown
### Un solo envío de SMS para todos: `_shared/sms.ts` y la tabla de rutas (TG-37, entrega 1)

Todos los SMS (códigos, avisos de viaje, SOS, campañas) salen por `sendSms()` de `supabase/functions/_shared/sms.ts`. Solo ese archivo importa `_shared/d7.ts`, y una prueba de `sms.test.ts` falla si otra función lo importa directo.

- **La tabla de rutas** es `platform_config.sms_routes`: para cada prefijo, la lista de proveedores en el orden en que se prueban, por ejemplo `{ "default": ["d7"], "+536": ["d7"] }`. Gana el prefijo más largo que coincide. Se acepta también como texto, como la guarda el panel.
- **Un prefijo tiene como mucho 6 dígitos, nunca un número entero:** `platform_config` se lee con la clave publicable (00517) y `sms_routes` no es una clave secreta, así que un número ahí sería público.
- **Si la tabla falta, no se puede leer en 1,5 s o está mal escrita**, todo sale por D7 (`DEFAULT_CHAIN`), con un aviso en el log que dice cuántas entradas se descartaron, nunca cuáles. Un nombre de proveedor que no está registrado se descarta. Una tabla rota o lenta no puede frenar los logins.
- **Si un proveedor no acepta el mensaje** (error HTTP, error en la respuesta, red, sin su secret), se prueba el siguiente de la lista con el mismo texto y el mismo código. Nunca se genera un código por proveedor ni se manda por dos a la vez.
- **Hoy solo está registrado D7**, así que todo sale como antes. La entrega 2 de TG-37 suma el segundo proveedor y carga la tabla; la entrega 3 pasa al siguiente proveedor también con el acuse de fallo y con el reenvío. Ojo: D7 acepta los envíos a +536 y los falla después (acuse `un_delivered` a los ~10 s), así que el paso por rechazo solo no les da ruta.
- Plan: `docs/superpowers/plans/2026-11-29-sms-routes-tg37-delivery-1.md`.
```

- [ ] **Step 3: Zone review and cross-review**

- `pnpm review:areas` lists the zones. Run the reviewer agents of each zone it names (expected: `edge-functions` and `access`), read-only, before the cross-review.
- Cross-review of the commits with the `cross-review-tricigo` skill; the PR gets its `Cross-review:` line.

- [ ] **Step 4: PR**

Template `.github/pull_request_template.md`, with:
- How it was validated: the vitest runs above with their output, the `tsc` check and CI's `check:ef-types`.
- Zones: what `pnpm review:areas` printed.
- Native / OTA: none (only Edge Functions).
- Migrations: none.
- Deploy after the merge, from an LF export of master (CLAUDE.md, "CLI de Supabase"): `send-sms-otp`, `send-sms` and `send-bulk-sms`, with `npx supabase@2.122.0 functions deploy … --use-api`, `verify_jwt` unchanged (`config.toml`). Order does not matter: there is no migration.
- After the deploy: one real login code to a `+535` test phone arrives (`sms_deliveries` row with `provider = 'd7'`), and `get_logs` of the three functions shows no `[sms]` warning.

## Self-review

- Spec coverage (TG-37 "Cómo se hace" 2 and 3, first bullet of 4): one interface (Task 3), the route table with prefix, fallback and text form (Task 1, Task 2 `loadSmsRoutes`), the move on rejection with the same code (Task 2). Steps 4 (second and third bullet), 5, 6 and 7 of the ticket are deliveries 2 and 3.
- Names used across tasks: `parseSmsRoutes`, `resolveSmsChain`, `loadSmsRoutes`, `smsChainFor`, `sendSms`, `d7Provider`, `SMS_PROVIDERS`, `DEFAULT_CHAIN`, `SMS_ROUTES_KEY`, `ROUTES_READ_TIMEOUT_MS`, `SmsMessage`, `SmsProvider`, `SmsProviderResult`, `SmsSendResult`, `SmsAttempt`, `SmsRoutes`, `SmsChainOptions`.

## Plan review

Work id `sms-routes-tg37-plan` (Codex, `cross-plan-tricigo`).

- **Round 1: BLOQUEADO.** The reviewer ran the baseline (4 files, 71 tests), the import and mock greps and `check-ef-pinned-imports`, and probed the proposed `sms.ts` in memory.
  - **B1 (P1):** routes by full number would sit in `platform_config`, which the publishable key reads for every key that `platform_config_is_secret` (00517) does not classify, so the numbers would be public. Fixed: keys are `default` or `+` and 1 to 6 digits; a longer key is dropped (tests `refuses "+5363123456"`, `takes a prefix of exactly 6 digits`). A per-number test route in delivery 2 needs storage that is not public.
  - **B2 (P1):** the read of `sms_routes` had no time limit, so a hanging read held every SMS before any provider was called. Fixed: `ROUTES_READ_TIMEOUT_MS` (1.5 s) with the query aborted through `abortSignal`, then `DEFAULT_CHAIN` (tests `gives up after ROUTES_READ_TIMEOUT_MS…`, `lets the SMS go out through D7 once the limit passes`). The fake database of `send-sms-otp/index.test.ts` gets `abortSignal`, or the table tests there would never read the row.
  - **R1 (P2):** the warning printed the dropped keys and names, which could be a phone number. Fixed: it prints a count only (test `says how many entries it dropped, never which`).
  - **R2 (P2):** a send that no provider accepted lost the `requestId` of the last attempt, which `send-sms` writes to `sms_log.twilio_sid` today. Fixed: the failure result and every attempt keep `requestId` (tests in `sms.test.ts` and `send-sms/index.test.ts`).
  - Same class, not named by the reviewer: a provider whose send hangs holds the next one. D7's `fetch` has no limit today; adding one changes D7's path, so it is a requirement of delivery 2, written in Risks.
- **Round 2: FIX_CONFIRMADO.** The reviewer ran the plan's `sms.ts` in memory: full numbers refused as object and as JSON text, a 6-digit prefix accepted; at 1,499 ms no send and at 1,500 ms the signal aborted and D7 called once. Negative controls (the 6-digit limit removed, the timeout removed) were caught by the planned tests.
