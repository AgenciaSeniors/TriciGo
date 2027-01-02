// ============================================================
// TriciGo: read the D7 prepaid balance (TG-29, 00710).
//
// Used by check-sms-balance (every 30 min) and by process-sms-dlr, which reads it before
// sending the "D7 se quedó sin saldo" alert: the DLR webhook is public behind a secret that
// travels in the URL, so a receipt alone is not proof that the account is out of credit. The
// balance comes from D7 with our own token, which nothing outside can change.
//
// Endpoint (D7 docs, verified 2026-08-07):
//   GET https://api.d7networks.com/messages/v1/balance
//   Accept: application/json · Authorization: Bearer <token>
//   200 → { "balance": 99.9999999 }
//   401 → { "detail": { "code": "ACCESS_TOKEN_...", "message": "..." } }
//
// Pure fetch, no Deno or remote imports, so vitest runs it with a stubbed fetch.
// ============================================================

export const D7_BALANCE_URL = 'https://api.d7networks.com/messages/v1/balance';

export interface D7BalanceRead {
  /** USD, or null when it could not be read. */
  balance: number | null;
  /** Why it could not be read; empty when it was. */
  error: string;
}

export async function fetchD7Balance(token: string, timeoutMs = 12_000): Promise<D7BalanceRead> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(D7_BALANCE_URL, {
      headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
      signal: ctrl.signal,
    });
    const payload = await res.json().catch(() => ({} as Record<string, unknown>));
    if (!res.ok) {
      // A 401 here is a revoked or rotated token: the same cause that would stop every send.
      return { balance: null, error: `http_${res.status}: ${JSON.stringify(payload).slice(0, 300)}` };
    }
    const raw = (payload as { balance?: unknown }).balance;
    const parsed = typeof raw === 'number' ? raw : Number.parseFloat(String(raw));
    if (!Number.isFinite(parsed)) {
      return { balance: null, error: `unparseable_balance: ${JSON.stringify(payload).slice(0, 300)}` };
    }
    return { balance: parsed, error: '' };
  } catch (err) {
    return { balance: null, error: `network: ${(err as Error).message}` };
  } finally {
    clearTimeout(timer);
  }
}
