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
  const n = typeof raw === 'number' ? raw
    : typeof raw === 'string' && AMOUNT.test(raw.trim()) ? Number(raw.trim())
    : Number.NaN;
  // A string that matches the pattern can still be too long for a double ("9" x 400 is Infinity).
  return Number.isFinite(n) ? n : null;
}

/**
 * Digits' own `message`, short, for the error text. Never the whole answer: its `data` carries
 * the customer id and the credit figures, and check-digits-balance keeps the error in
 * sms_digits_balance_error, which the publishable key can read (00517 hides only names that look
 * like secrets). A key-looking word in the message is masked; the secret key itself never leaves
 * this file (only its HMAC of the empty body does).
 */
function digitsMessage(payload: unknown): string {
  const message = (payload as { message?: unknown } | null)?.message;
  if (typeof message !== 'string' || !message.trim()) return '';
  return `: ${message.trim().replace(/\b(pk|sk)_[A-Za-z0-9_-]+/g, '$1_…').slice(0, 120)}`;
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
      | { success?: unknown; message?: unknown; data?: { spendableCredit?: unknown } | null }
      | null;
    // The body can stall after the headers: the abort then ends the read, which is a timeout,
    // not a refusal.
    if (ctrl.signal.aborted) return { balance: null, error: `timeout: no answer in ${timeoutMs} ms` };
    if (!res.ok) {
      // A 401 is a revoked or rotated credential: the same cause that would stop every send.
      return { balance: null, error: `http_${res.status}${digitsMessage(payload)}` };
    }
    if (payload?.success !== true) return { balance: null, error: `not_success${digitsMessage(payload)}` };
    const raw = payload.data?.spendableCredit;
    const balance = amount(raw);
    if (balance === null) {
      return { balance: null, error: `unparseable_balance: spendableCredit=${String(JSON.stringify(raw ?? null)).slice(0, 40)}` };
    }
    return { balance, error: '' };
  } catch (err) {
    if (ctrl.signal.aborted) return { balance: null, error: `timeout: no answer in ${timeoutMs} ms` };
    return { balance: null, error: `network: ${(err as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}
