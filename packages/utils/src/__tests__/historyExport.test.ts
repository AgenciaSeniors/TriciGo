import { describe, it, expect, assert, vi } from 'vitest';
import { generateWalletCSV, generateHistoryCSV, rideHistoryStatus } from '../historyExport';

describe('generateWalletCSV', () => {
  // Real prod shapes: a gift is ONE transfer_out for both parties; a tip is
  // adjustment+tip (rider debit + driver credit); a mixed ride touches the
  // driver's tricicoin twice. Amounts are whole TRC units (no /100).
  const txns = [
    { id: '1', type: 'transfer_out', reference_type: 'wallet_transfer', description: 'GIFT_IN_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'sender', amount: -3000 }, { account_id: 'me', amount: 3000 }] },
    { id: '2', type: 'transfer_out', reference_type: 'wallet_transfer', description: 'GIFT_OUT_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'me', amount: -3000 }, { account_id: 'other', amount: 3000 }] },
    { id: '3', type: 'adjustment', reference_type: 'tip', description: 'TIP_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'rider', amount: -480 }, { account_id: 'me', amount: 480 }] },
    { id: '4', type: 'ride_payment', reference_type: 'ride', description: 'MIXED_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'me', amount: -720 }, { account_id: 'plat', amount: 720 }, { account_id: 'me', amount: 2400 }] },
    { id: '5', type: 'adjustment', reference_type: 'cancellation_penalty', description: 'PENALTY_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'me', amount: -200 }] },
    { id: '6', type: 'recharge', reference_type: 'payment_intent', description: 'RECHARGE_TEST', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'me', amount: 11600 }] },
  ];

  const csv = generateWalletCSV(txns, 'me', 'es');
  const lines = csv.split('\n');
  const lineOf = (desc: string) => lines.find((l) => l.includes(desc)) ?? '';

  it('gift received → "Regalo recibido" + positive whole amount (not the sender debit)', () => {
    const l = lineOf('GIFT_IN_TEST');
    expect(l).toContain('Regalo recibido');
    expect(l).toContain('3000');
    expect(l).not.toContain('-3000');
  });

  it('gift sent → "Regalo enviado" + negative', () => {
    const l = lineOf('GIFT_OUT_TEST');
    expect(l).toContain('Regalo enviado');
    expect(l).toContain('-3000');
  });

  it('tip received → "Propina recibida" + 480 (the driver credit, not the rider debit)', () => {
    const l = lineOf('TIP_TEST');
    expect(l).toContain('Propina recibida');
    expect(l).toContain('480');
    expect(l).not.toContain('-480');
  });

  it('mixed ride → net +1680 (sums both tricicoin entries, not -720 / 2400)', () => {
    const l = lineOf('MIXED_TEST');
    expect(l).toContain('Ingreso por viaje');
    expect(l).toContain('1680');
  });

  it('cancellation penalty → label + -200', () => {
    const l = lineOf('PENALTY_TEST');
    expect(l).toContain('Penalización por cancelación');
    expect(l).toContain('-200');
  });

  it('recharge → 11600 whole units (NOT divided by 100)', () => {
    const l = lineOf('RECHARGE_TEST');
    expect(l).toContain('Recarga');
    expect(l).toContain('11600');
    expect(l).not.toContain('116.00');
  });

  it('English locale uses English labels', () => {
    const firstTxn = txns[0];
    assert(firstTxn);
    const csvEn = generateWalletCSV([firstTxn], 'me', 'en');
    expect(csvEn.split('\n')[1]).toContain('Gift received');
  });

  // TG-97: the list now also has rows other people created (a gift received carries the sender's
  // note), so a note that starts like a formula must not run in the spreadsheet.
  it('a gift note that starts like a formula is written as text', () => {
    const gift = [{ id: 'g', type: 'transfer_out', reference_type: 'wallet_transfer', metadata: { kind: 'gift' },
      description: '=HYPERLINK("https://evil.example","Cobra aquí")', created_at: '2026-06-07T03:00:00Z',
      ledger_entries: [{ account_id: 'me', amount: 200 }] }];
    const row = generateWalletCSV(gift, 'me', 'es').split('\n')[1] ?? '';
    expect(row).toContain(`"'=HYPERLINK(""https://evil.example"",""Cobra aquí"")"`);
    expect(row).not.toMatch(/,=HYPERLINK/);
  });

  it.each([
    ['es', 'Fecha,Tipo,Descripción,Monto (TriciCoin),Balance (TriciCoin)'],
    ['en', 'Date,Type,Description,Amount (TriciCoin),Balance (TriciCoin)'],
  ] as const)('labels both wallet columns in %s even without movements', (locale, header) => {
    expect(generateWalletCSV([], 'me', locale)).toBe(header);
    expect(generateWalletCSV(txns, 'me', locale).split('\n')[0]).toBe(header);
  });
});

describe('generateHistoryCSV service labels', () => {
  const ride = (service_type: string) => ({
    id: 'abcdef123456', status: 'completed', service_type, payment_method: 'cash',
    pickup_address: 'A', dropoff_address: 'B', estimated_fare_cup: 1000, final_fare_cup: 1000,
    estimated_fare_trc: null, final_fare_trc: null, estimated_distance_m: 1000, actual_distance_m: null,
    estimated_duration_s: 600, actual_duration_s: null, created_at: '2026-06-07T03:00:00Z',
    completed_at: '2026-06-07T03:10:00Z', canceled_at: null,
  });

  it.each([
    ['es', 'Tarifa CUP', 'Tarifa TriciCoin'],
    ['en', 'Fare CUP', 'Fare TriciCoin'],
  ] as const)('distinguishes the two fare columns in %s', (locale, pesos, coins) => {
    const columns = generateHistoryCSV([], locale).split(',');
    expect(columns).toHaveLength(11);
    expect(columns.slice(7, 9)).toEqual([pesos, coins]);
  });

  it('keeps the fare under its header when the date and time have a comma between them', () => {
    const date = vi.spyOn(Date.prototype, 'toLocaleDateString').mockReturnValueOnce('06/06/2026, 11:10 p.m.');
    try {
      const row = generateHistoryCSV([ride('moto_standard')]).split('\n')[1];
      expect(row).toBe('abcdef12,"06/06/2026, 11:10 p.m.",Completado,Moto,Efectivo,A,B,1000,0,1.0,10');
    } finally {
      date.mockRestore();
    }
  });

  it('labels moto_deportiva instead of the raw slug', () => {
    expect(generateHistoryCSV([ride('moto_deportiva')], 'es').split('\n')[1]).toContain('Moto Deportiva');
    expect(generateHistoryCSV([ride('moto_deportiva')], 'en').split('\n')[1]).not.toContain('moto_deportiva');
  });

  it('labels a disputed ride instead of the raw status', () => {
    const disputed = { ...ride('moto_standard'), status: 'disputed' };
    expect(generateHistoryCSV([disputed], 'es').split('\n')[1]).toContain('En disputa');
    expect(generateHistoryCSV([disputed], 'en').split('\n')[1]).toContain('Disputed');
  });
});

describe('rideHistoryStatus', () => {
  it('keeps completed and disputed, and shows every other status as cancelled', () => {
    expect(rideHistoryStatus('completed')).toBe('completed');
    expect(rideHistoryStatus('disputed')).toBe('disputed');
    expect(rideHistoryStatus('canceled')).toBe('canceled');
  });
});

// TG-123: the export is read as "what I paid".
describe('generateHistoryCSV fares', () => {
  const ride = (extra: Record<string, unknown>) => ({
    id: 'abcdef123456', status: 'completed', service_type: 'moto_standard', payment_method: 'cash',
    pickup_address: 'A', dropoff_address: 'B', estimated_fare_cup: 6384, final_fare_cup: null,
    estimated_fare_trc: 6384, final_fare_trc: null, discount_amount_cup: 893, estimated_distance_m: 1000,
    actual_distance_m: null, estimated_duration_s: 600, actual_duration_s: null,
    created_at: '2026-06-07T03:00:00Z', completed_at: null, canceled_at: null, ...extra,
  });
  /** [fare CUP, fare TRC, km, minutes] */
  const tail = (extra: Record<string, unknown>) =>
    (generateHistoryCSV([ride(extra)], 'es').split('\n')[1] ?? '').split(',').slice(-4);

  it('exports 0 for a canceled ride, never its estimate', () => {
    expect(tail({ status: 'canceled' })).toEqual(['0', '0', '1.0', '10']);
  });

  it('exports the cancellation fee of an old ride that paid one', () => {
    expect(tail({ status: 'canceled', cancellation_fee_cup: 200 }).slice(0, 2)).toEqual(['200', '200']);
  });

  it('exports the final fare of a completed ride as stored', () => {
    expect(tail({ final_fare_cup: 5491, final_fare_trc: 5491 }).slice(0, 2)).toEqual(['5491', '5491']);
  });

  it('leaves the fare empty while nothing was charged', () => {
    expect(tail({ status: 'searching' }).slice(0, 2)).toEqual(['', '']);
  });
});
