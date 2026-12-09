// ============================================================
// TriciGo: read the Digits Cloud prepaid balance (TG-37).
//
// Used by check-digits-balance (every 30 min). When the balance runs out, Digits refuses every
// send, _shared/sms.ts moves to the next provider, and a +536 code goes to D7, which never
// delivers there. Mirrors _shared/d7-balance.ts.
//
// Endpoint (public spec https://api.totp.digits-cloud.com/openapi/v1.json, read 2026-12-09):
//   GET https://api.totp.digits-cloud.com/api/Account/Balance
//   X-Public-Key: pk_… · X-SecretHash: Base64(HMAC-SHA256("", secretKey))
//   200 → { success, message, data: { customerId, availableCredit, creditLimit, spendableCredit, currency } }
//         Amounts are USD, as JSON numbers or numeric strings. spendableCredit
//         (availableCredit + creditLimit) is what is left to spend: a send that costs more is refused.
//   401 → bad credential or signature · 403 → the caller's IP is not in the credential's allow list
//
// Pure fetch and Web Crypto, no Deno or remote imports, so vitest runs it with a stubbed fetch.
// It does not touch the send endpoints: the guard in sms.test.ts lets only _shared/sms.ts send.
// ============================================================
import { digitsSignature } from './digits-auth.ts';

export const DIGITS_BALANCE_URL = 'https://api.totp.digits-cloud.com/api/Account/Balance';

export interface DigitsBalanceRead {
  /** USD left to spend, or null when it could not be read. */
  balance: number | null;
  /** Why it could not be read; empty when it was. Never carries a key. */
  error: string;
}

// The spec's pattern for its decimal amounts.
const AMOUNT = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;

function amount(raw: unknown): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  if (typeof raw === 'string' && AMOUNT.test(raw.trim())) return Number(raw.trim());
  return null;
}

/** The answer, short, for the error text. The keys only travel in the request headers. */
function brief(payload: unknown): string {
  try {
    return JSON.stringify(payload ?? null).slice(0, 300);
  } catch {
    return '?';
  }
}

export async function fetchDigitsBalance(
  publicKey: string,
  secretKey: string,
  timeoutMs = 12_000,
): Promise<DigitsBalanceRead> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(DIGITS_BALANCE_URL, {
      headers: {
        Accept: 'application/json',
        'X-Public-Key': publicKey,
        'X-SecretHash': await digitsSignature(secretKey, ''),
      },
      signal: ctrl.signal,
    });
    const payload = (await res.json().catch(() => null)) as
      | { success?: unknown; data?: { spendableCredit?: unknown } | null }
      | null;
    if (!res.ok) {
      // A 401 is a revoked or rotated credential: the same cause that would stop every send.
      return { balance: null, error: `http_${res.status}: ${brief(payload)}` };
    }
    if (payload?.success !== true) return { balance: null, error: `not_success: ${brief(payload)}` };
    const balance = amount(payload.data?.spendableCredit);
    if (balance === null) return { balance: null, error: `unparseable_balance: ${brief(payload)}` };
    return { balance, error: '' };
  } catch (err) {
    if (ctrl.signal.aborted) return { balance: null, error: `timeout: no answer in ${timeoutMs} ms` };
    return { balance: null, error: `network: ${(err as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}
