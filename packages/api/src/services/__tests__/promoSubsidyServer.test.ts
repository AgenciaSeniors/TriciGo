// ============================================================
// TG-109: the driver's screens, the lists and the receipt read what TriciGo pays for a passenger's
// discount from the ledger transaction `promo_subsidy:<ride>` (getDriverPromoSubsidy and
// withPromoSubsidy). RLS lets a driver read a ledger transaction only when
// it is theirs (lt_select: created_by = auth.uid()), so the reading depends on
// complete_ride_and_pay writing that transaction with created_by = the driver.
// If a rewrite changed that, the read would return 0 rows with no error, and the
// receipt and the earnings would leave the subsidy out without anyone noticing.
//
// This reads the newest migration that writes the transaction and checks it.
// ============================================================

import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const DIR = fileURLToPath(new URL('../../../../../supabase/migrations/', import.meta.url));

/** Whether a migration can change the subsidy. One that only looks it up by its key (00801) cannot. */
function canChangeSubsidy(sql: string): boolean {
  if (!sql.includes("'promo_subsidy:'")) return false;
  return /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+(?:ONLY\s+)?(?:public\.)?ledger_(?:transactions|entries)\b/i.test(sql)
    || sql.replace(/idempotency_key\s*=\s*'promo_subsidy:'/g, '').includes("'promo_subsidy:'");
}

/** Split on commas outside parentheses and quotes. */
function topLevelList(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = '';
  for (const ch of text) {
    if (ch === "'") quoted = !quoted;
    if (!quoted && ch === '(') depth++;
    if (!quoted && ch === ')') depth--;
    if (!quoted && depth === 0 && ch === ',') {
      parts.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  parts.push(current.trim());
  return parts;
}

/** The `column = value` pairs of the INSERT INTO ledger_transactions that writes the subsidy. */
function subsidyInsert(sql: string): Map<string, string> | null {
  const insert = /INSERT INTO\s+(?:public\.)?ledger_transactions\s*\(([^)]*)\)\s*VALUES\s*\(([\s\S]*?)\)\s*RETURNING/gi;
  for (const match of sql.matchAll(insert)) {
    const values = topLevelList(match[2] ?? '');
    if (!values.some((v) => v.includes("'promo_subsidy:'"))) continue;
    const columns = topLevelList(match[1] ?? '');
    return new Map(columns.map((c, i) => [c.toLowerCase(), values[i] ?? '']));
  }
  return null;
}

describe("the server writes the promotion subsidy as the driver's own transaction", () => {
  const files = readdirSync(DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
    .filter((f) => canChangeSubsidy(readFileSync(DIR + f, 'utf8')));

  it.each([
    ['a lookup by its key', "SELECT e.amount FROM ledger_transactions t WHERE t.idempotency_key = 'promo_subsidy:' || r.id", false],
    ['another owner', "UPDATE public.ledger_transactions SET created_by = v_other WHERE idempotency_key = 'promo_subsidy:' || p_ride_id::TEXT", true],
    ['a deletion', "DELETE FROM ledger_transactions WHERE idempotency_key = 'promo_subsidy:' || p_ride_id::TEXT", true],
    ['the key built apart', "v_key := 'promo_subsidy:' || p_ride_id::TEXT; PERFORM post_entry(v_key)", true],
    ['another transaction', "UPDATE ledger_transactions SET status = 'posted' WHERE idempotency_key = 'ride_payment:' || p_ride_id", false],
  ])('%s', (_name, sql, looked) => {
    expect(canChangeSubsidy(sql)).toBe(looked);
  });

  it('a migration writes the subsidy transaction', () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it('the newest one sets created_by to the ride\'s driver, so lt_select lets the driver read it', () => {
    const newest = files[files.length - 1]!;
    const pairs = subsidyInsert(readFileSync(DIR + newest, 'utf8'));
    expect(pairs, `${newest}: no INSERT INTO ledger_transactions with 'promo_subsidy:'`).not.toBeNull();
    expect(pairs!.get('created_by'), newest).toBe('v_driver_user_id');
    expect(pairs!.get('idempotency_key'), newest).toBe("'promo_subsidy:' || p_ride_id::TEXT");
  });
});
