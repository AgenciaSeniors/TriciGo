import { describe, it, expect } from 'vitest';
import { signedLedgerAmountForAccount, classifyWalletTxn, walletTxnIcon } from '../ledger';

describe('signedLedgerAmountForAccount', () => {
  it('sums multiple entries for the same account (mixed ride: wallet credit + commission debit)', () => {
    // "Ganancia conductor mixto": +wallet portion and −commission both land on
    // the driver's tricicoin account in one transaction. Net = 4000 − 1167.
    const entries = [
      { account_id: 'driver-tc', amount: 4000 },
      { account_id: 'driver-tc', amount: -1167 },
      { account_id: 'platform', amount: 1167 },
    ];
    expect(signedLedgerAmountForAccount(entries, 'driver-tc')).toBe(2833);
  });

  it('picks the driver credit for a tip, not the rider debit (regression: "Ajuste −778")', () => {
    // add_tip inserts the rider debit first, then the driver credit. Reading
    // entries[0] showed −778; the driver actually received +778.
    const entries = [
      { account_id: 'rider-cash', amount: -778 },
      { account_id: 'driver-tc', amount: 778 },
    ];
    expect(signedLedgerAmountForAccount(entries, 'driver-tc')).toBe(778);
    expect(signedLedgerAmountForAccount(entries, 'rider-cash')).toBe(-778);
  });

  it('handles a single-account transaction (commission on a cash ride)', () => {
    expect(signedLedgerAmountForAccount([{ account_id: 'driver-tc', amount: -1167 }], 'driver-tc')).toBe(-1167);
  });

  it('falls back to the first entry when the account is unknown', () => {
    expect(signedLedgerAmountForAccount([{ account_id: 'a', amount: 50 }], undefined)).toBe(50);
  });

  it('falls back to the first entry when no entry matches the account', () => {
    expect(signedLedgerAmountForAccount([{ account_id: 'a', amount: 50 }], 'z')).toBe(50);
  });

  it('returns 0 for empty or missing entries', () => {
    expect(signedLedgerAmountForAccount([], 'x')).toBe(0);
    expect(signedLedgerAmountForAccount(undefined, 'x')).toBe(0);
    expect(signedLedgerAmountForAccount(null, 'x')).toBe(0);
  });
});

describe('classifyWalletTxn', () => {
  it('gift received: transfer_out + wallet_transfer, recipient credit → kind gift, direction in', () => {
    const tx = {
      type: 'transfer_out',
      reference_type: 'wallet_transfer',
      ledger_entries: [
        { account_id: 'sender', amount: -3000 },
        { account_id: 'me', amount: 3000 },
      ],
    };
    const v = classifyWalletTxn(tx, 'me');
    expect(v).toMatchObject({ kind: 'gift', direction: 'in', isCredit: true, isZero: false, signedAmount: 3000 });
  });

  it('gift sent: same transaction from the sender → direction out, debit', () => {
    const tx = {
      type: 'transfer_out',
      reference_type: 'wallet_transfer',
      ledger_entries: [
        { account_id: 'me', amount: -3000 },
        { account_id: 'recipient', amount: 3000 },
      ],
    };
    const v = classifyWalletTxn(tx, 'me');
    expect(v).toMatchObject({ kind: 'gift', direction: 'out', isCredit: false, signedAmount: -3000 });
  });

  it('detects a gift via metadata.kind when reference_type is absent', () => {
    const tx = {
      type: 'transfer_out',
      reference_type: null,
      metadata: { kind: 'gift' },
      ledger_entries: [{ account_id: 'me', amount: 500 }],
    };
    expect(classifyWalletTxn(tx, 'me').kind).toBe('gift');
  });

  it('tip received (driver) vs tip sent (rider): kind tip, direction by sign', () => {
    const tx = {
      type: 'adjustment',
      reference_type: 'tip',
      ledger_entries: [
        { account_id: 'rider', amount: -480 },
        { account_id: 'driver', amount: 480 },
      ],
    };
    expect(classifyWalletTxn(tx, 'driver')).toMatchObject({ kind: 'tip', direction: 'in', isCredit: true });
    expect(classifyWalletTxn(tx, 'rider')).toMatchObject({ kind: 'tip', direction: 'out', isCredit: false });
  });

  it('mixed ride (3 entries, driver tricicoin touched twice) → kind ride, net +1680', () => {
    const tx = {
      type: 'ride_payment',
      reference_type: 'ride',
      ledger_entries: [
        { account_id: 'driver-tc', amount: -720 },   // commission
        { account_id: 'platform', amount: 720 },
        { account_id: 'driver-tc', amount: 2400 },    // earning
      ],
    };
    expect(classifyWalletTxn(tx, 'driver-tc')).toMatchObject({ kind: 'ride', signedAmount: 1680, isCredit: true });
  });

  it('recharge → kind recharge, credit', () => {
    const tx = { type: 'recharge', reference_type: 'payment_intent', ledger_entries: [{ account_id: 'me', amount: 11600 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'recharge', direction: 'in', isCredit: true });
  });

  it('cancellation penalty → kind penalty, debit', () => {
    const tx = { type: 'adjustment', reference_type: 'cancellation_penalty', ledger_entries: [{ account_id: 'me', amount: -200 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'penalty', direction: 'out', isCredit: false });
  });

  it('referral bonus → kind bonus', () => {
    const tx = {
      type: 'promo_credit',
      reference_type: 'referral',
      ledger_entries: [{ account_id: 'platform', amount: -94 }, { account_id: 'me', amount: 94 }],
    };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'bonus', direction: 'in' });
  });

  it('commission → kind commission', () => {
    const tx = { type: 'commission', reference_type: 'ride', ledger_entries: [{ account_id: 'me', amount: -887 }, { account_id: 'platform', amount: 887 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'commission', isCredit: false });
  });

  it('admin adjustment: debit → adjustment, credit → refund', () => {
    const debit = { type: 'adjustment', reference_type: 'admin_adjustment', ledger_entries: [{ account_id: 'me', amount: -100 }] };
    const credit = { type: 'adjustment', reference_type: 'admin_adjustment', ledger_entries: [{ account_id: 'me', amount: 100 }] };
    expect(classifyWalletTxn(debit, 'me').kind).toBe('adjustment');
    expect(classifyWalletTxn(credit, 'me').kind).toBe('refund');
  });

  it('zero net → isZero true, direction neutral, not credit', () => {
    const tx = { type: 'adjustment', reference_type: 'wallet_unify', ledger_entries: [{ account_id: 'me', amount: 0 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ isZero: true, direction: 'neutral', isCredit: false, signedAmount: 0 });
  });

  // PASS2: real live types (mig 00398) fell through to the 'transfer' fallback,
  // which the web labelled "Regalo enviado/recibido".
  it('insurance_premium → kind insurance (was mislabelled as a sent gift)', () => {
    const tx = { type: 'insurance_premium', reference_type: 'ride', ledger_entries: [{ account_id: 'me', amount: -120 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'insurance', isCredit: false });
  });

  it('refund type → kind refund (was mislabelled as a received gift)', () => {
    const tx = { type: 'refund', reference_type: 'payment_intent', ledger_entries: [{ account_id: 'me', amount: 5000 }] };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'refund', isCredit: true });
  });

  it('quota_purchase / quota_deduction → kind adjustment, never transfer', () => {
    const buy = { type: 'quota_purchase', ledger_entries: [{ account_id: 'me', amount: -300 }] };
    const ded = { type: 'quota_deduction', ledger_entries: [{ account_id: 'me', amount: -50 }] };
    expect(classifyWalletTxn(buy, 'me').kind).toBe('adjustment');
    expect(classifyWalletTxn(ded, 'me').kind).toBe('adjustment');
  });

  // USD-anchored wallet (migs 00442-00444): the daily revaluation posts a
  // double-entry `fx_revaluation` txn on the user wallet. It fell through to the
  // 'transfer' fallback and was labelled "Regalo" in the history (4 live rows in
  // prod touched customer_cash + tricicoin). It is its own kind.
  it('fx_revaluation up → kind fx, credit (was mislabelled as a received gift)', () => {
    const tx = {
      type: 'fx_revaluation',
      ledger_entries: [
        { account_id: 'me', amount: 130 },
        { account_id: 'platform_fx_reserve', amount: -130 },
      ],
    };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'fx', direction: 'in', isCredit: true });
  });

  it('fx_revaluation down → kind fx, debit', () => {
    const tx = {
      type: 'fx_revaluation',
      ledger_entries: [
        { account_id: 'me', amount: -90 },
        { account_id: 'platform_fx_reserve', amount: 90 },
      ],
    };
    expect(classifyWalletTxn(tx, 'me')).toMatchObject({ kind: 'fx', direction: 'out', isCredit: false });
  });
});

describe('walletTxnIcon', () => {
  it('gift direction → arrow in/out', () => {
    expect(walletTxnIcon({ kind: 'gift', direction: 'in' })).toBe('arrow-down');
    expect(walletTxnIcon({ kind: 'gift', direction: 'out' })).toBe('arrow-up');
    expect(walletTxnIcon({ kind: 'transfer', direction: 'in' })).toBe('arrow-down');
  });
  it('tip → heart', () => {
    expect(walletTxnIcon({ kind: 'tip', direction: 'in' })).toBe('heart');
  });
  it('maps the remaining kinds', () => {
    expect(walletTxnIcon({ kind: 'recharge', direction: 'in' })).toBe('add-circle');
    expect(walletTxnIcon({ kind: 'ride', direction: 'out' })).toBe('car');
    expect(walletTxnIcon({ kind: 'commission', direction: 'out' })).toBe('trending-down');
    expect(walletTxnIcon({ kind: 'bonus', direction: 'in' })).toBe('gift');
    expect(walletTxnIcon({ kind: 'penalty', direction: 'out' })).toBe('remove-circle');
    expect(walletTxnIcon({ kind: 'refund', direction: 'in' })).toBe('refresh');
    expect(walletTxnIcon({ kind: 'adjustment', direction: 'out' })).toBe('swap-horizontal');
    expect(walletTxnIcon({ kind: 'fx', direction: 'in' })).toBe('swap-vertical');
  });
});

// ── TG-122: the server's movement kinds, shared with the 00778 rehearsal ─────────────────────
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { WalletMovementKind } from '@tricigo/types';
import {
  classifyWalletMovement,
  walletMovementGroup,
  movementMatchesFilter,
  WALLET_MOVEMENT_FILTERS,
  giftReviewReasons,
  movementNote,
  movementNoteLines,
} from '../ledger';

describe('classifyWalletMovement (mirror of 00778 _wallet_movement_kind)', () => {
  const rows = readFileSync(join(__dirname, '../../../../supabase/tests/00778/kinds.psv'), 'utf8')
    .split(/\r?\n/)
    .filter((l) => l !== '' && !l.startsWith('#'))
    .map((l) => l.split('|'));

  it('reads the shared fixtures', () => {
    expect(rows.length).toBeGreaterThanOrEqual(20);
  });

  it.each(rows)('%s / %s / %s is %s in group "%s"', (type, ref, metaKind, kind, group) => {
    const got = classifyWalletMovement(type, ref || null, metaKind || null);
    expect(got).toBe(kind);
    expect(walletMovementGroup(got)).toBe(group || null);
  });

  it('"all" shows every kind, a group only its own', () => {
    expect(WALLET_MOVEMENT_FILTERS).toEqual(['all', 'rides', 'recharges', 'gifts', 'bonuses', 'adjustments']);
    expect(movementMatchesFilter('commission', 'all')).toBe(true);
    expect(movementMatchesFilter('commission', 'rides')).toBe(false);
    expect(movementMatchesFilter('gift_reversal', 'gifts')).toBe(true);
    expect(movementMatchesFilter('fx', 'adjustments')).toBe(true);
    expect(movementMatchesFilter('refund', 'adjustments')).toBe(false);
  });

  it('a positive staff adjustment is an adjustment, never a refund', () => {
    expect(classifyWalletMovement('adjustment', 'admin_action', null)).toBe('adjustment');
  });
});

describe('giftReviewReasons', () => {
  it('never flags a gift by its amount alone', () => {
    expect(giftReviewReasons({ amount: 9_999, senderName: 'Ana', recipientName: 'Luis' })).toEqual([]);
    expect(giftReviewReasons({ amount: 10_000, senderName: 'Ana', recipientName: 'Luis' })).toEqual([]);
    expect(giftReviewReasons({ amount: 1_000_000, senderName: 'Ana', recipientName: 'Luis' })).toEqual([]);
  });

  it('flags the same name after case, spaces and accents, with different accounts', () => {
    expect(giftReviewReasons({ amount: 50, senderName: '  José  Pérez', recipientName: 'jose perez ' })).toEqual(['same_name']);
    expect(giftReviewReasons({ amount: 20_000, senderName: 'María', recipientName: 'MARIA' })).toEqual(['same_name']);
  });

  it('never flags a reversal, a platform sender or empty or placeholder names by name', () => {
    expect(giftReviewReasons({ amount: 50_000, senderName: 'Ana', recipientName: 'Ana', isReversal: true })).toEqual([]);
    expect(giftReviewReasons({ amount: 50, senderName: 'TriciGo', recipientName: 'TriciGo', fromPlatform: true })).toEqual([]);
    expect(giftReviewReasons({ amount: 50, senderName: '', recipientName: '' })).toEqual([]);
    expect(giftReviewReasons({ amount: 50, senderName: 'Alguien', recipientName: 'alguien' })).toEqual([]);
    expect(giftReviewReasons({ amount: 50, senderName: null, recipientName: 'Ana' })).toEqual([]);
  });
});

// ── The second line of a movement (00820) ────────────────────────────────────────────────────
describe('movementNote', () => {
  const says = (title: string, description: string | null, kind: WalletMovementKind = 'adjustment', gift_note: string | null = null) =>
    movementNote({ kind, description, gift_note }, title);

  it('is the text stored with the movement, whatever the language of the title', () => {
    expect(says('Pago de viaje', 'Pago de viaje #1a2b3c4d', 'ride')).toBe('Pago de viaje #1a2b3c4d');
    expect(says('Ride payment', 'Pago de viaje #1a2b3c4d', 'ride')).toBe('Pago de viaje #1a2b3c4d');
    expect(says('Ajuste', 'Devolución del viaje del 12/12')).toBe('Devolución del viaje del 12/12');
    expect(says('Bono', 'Bono de referido - codigo ROSA12', 'bonus')).toBe('Bono de referido - codigo ROSA12');
    expect(says('Ajuste', '🎁')).toBe('🎁');
  });

  it('is not shown when it only repeats the title', () => {
    expect(says('Comisión', 'comision', 'commission')).toBeNull();
    expect(says('Comisión · Hotel Nacional', 'Comisión.', 'commission')).toBeNull();
    expect(says('Pago de viaje', 'Pago de viaje', 'ride')).toBeNull();
    // A word inside another one is not a repetition.
    expect(says('Ajuste', 'Aj')).toBe('Aj');
  });

  it('does not repeat, in Spanish, the kind that the title says in another language', () => {
    for (const title of ['Ajuste por tipo de cambio', 'Exchange rate adjustment', 'Ajuste cambial']) {
      expect(says(title, 'Ajuste por tipo de cambio (ancla USD)', 'fx')).toBeNull();
    }
    expect(says('Gift reversed', 'Reversión de regalo', 'gift_reversal')).toBeNull();
    expect(says('Cancellation penalty', 'Penalización por cancelación de viaje', 'penalty')).toBeNull();
    expect(says('Transfer sent', 'Transferencia P2P', 'transfer')).toBeNull();
    // Another text of the same kinds is shown.
    expect(says('Exchange rate adjustment', 'Corrección de la tasa del 3/12', 'fx')).toBe('Corrección de la tasa del 3/12');
  });

  it('is the note of a gift, and the stored text of a gift from the team', () => {
    expect(says('Regalo recibido', null, 'gift', 'Para el café')).toBe('Para el café');
    expect(says('Regalo recibido', 'otro texto', 'gift', 'Para el café')).toBe('Para el café');
    expect(says('Regalo recibido', 'Gracias por tu paciencia', 'gift')).toBe('Gracias por tu paciencia');
    expect(says('Regalo recibido', null, 'gift')).toBeNull();
    // What a person wrote for the other one stays, even if it is the title.
    expect(says('Regalo recibido', null, 'gift', 'Regalo')).toBe('Regalo');
  });

  it('takes more lines with large text, so that the same words are read', () => {
    expect([0.85, 1, 1.15, 1.5, 2, 3.1, NaN].map(movementNoteLines)).toEqual([3, 3, 4, 5, 6, 6, 3]);
  });

  it('is one line of text, and cannot turn the row around', () => {
    expect(says('Ajuste', '  Devolución\n\tdel \u00a0viaje  ')).toBe('Devolución del viaje');
    expect(says('Ajuste', 'Pago \u202e000,1\u202c de \u2067más\u2069')).toBe('Pago 000,1 de más');
    expect(says('Ajuste', '<b>https://evil.example</b>')).toBe('<b>https://evil.example</b>');
    expect(says('Ajuste', 'Devo\u200bluci\u00adón\ufeff')).toBe('Devolución');
    // The characters that join an emoji stay in it, and a text made only of hidden ones is no text.
    expect(says('Ajuste', 'Para la 👨\u200d👩\u200d👧')).toBe('Para la 👨\u200d👩\u200d👧');
    for (const empty of [null, '', '   ', '\u202e', '\u200b', '\u200c\u200d', ' \ufe0f\u2060 ']) {
      expect(says('Ajuste', empty), JSON.stringify(empty)).toBeNull();
      expect(says('Regalo recibido', null, 'gift', empty), JSON.stringify(empty)).toBeNull();
    }
  });
});
