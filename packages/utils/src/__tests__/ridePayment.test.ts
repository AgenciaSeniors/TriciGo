import { describe, expect, it } from 'vitest';
import { isChargedSplit } from '../fareSplit';
import { confirmedFigure, estimatedFigure, sayFigure, UNKNOWN_FIGURE } from '../moneyFigure';
import { requesterShareFigure, ridePaymentPhase, ridePaymentTexts, ridePaymentView, shownRidePaymentKind } from '../ridePayment';
import { formatCUP, formatTRC } from '../currency';

const base = {
  status: 'in_progress',
  payment_method: 'cash',
  estimated_fare_cup: 1544,
  final_fare_cup: null,
  final_fare_trc: null,
  discount_amount_cup: 0,
  tip_amount: 0,
};

describe('sayFigure: the one place that writes an amount', () => {
  it('confirmed as it is, estimated with "~", unknown not at all', () => {
    expect(sayFigure(confirmedFigure(1544), formatCUP)).toBe('1,544 CUP');
    expect(sayFigure(estimatedFigure(0), formatTRC)).toBe('~0 TriciCoin');
    expect(sayFigure(UNKNOWN_FIGURE, formatCUP)).toBeNull();
  });
});

describe('ridePaymentPhase', () => {
  it.each([
    ['searching', 'before'],
    ['accepted', 'before'],
    ['driver_en_route', 'before'],
    ['arrived_at_pickup', 'before'],
    ['in_progress', 'before'],
    ['arrived_at_destination', 'arrived'],
    ['completed', 'closed'],
    ['disputed', 'closed'],
    ['canceled', null],
    [null, null],
  ])('%s → %s', (status, phase) => {
    expect(ridePaymentPhase(status)).toBe(phase);
  });
});

/** The amounts of a view alone. What is known of each one, and so how it is said, is in the paymentTable screen test of each app. */
const amounts = (...args: Parameters<typeof ridePaymentView>) => {
  const v = ridePaymentView(...args);
  return v && { phase: v.phase, kind: v.kind, fixed: v.fixed, cashCup: v.cash.cup, walletTrc: v.wallet.cup, companyCup: v.company.cup, tipTrc: v.tip.cup };
};
const texts = (view: Parameters<typeof ridePaymentTexts>[0], notAboard = false) => ridePaymentTexts(view, notAboard)!;

describe('ridePaymentView', () => {
  it('a figure is final only on a closed ride with final_fare_cup', () => {
    expect(amounts({ ...base, status: 'arrived_at_destination' })?.fixed).toBe(false);
    // complete_ride_and_pay writes final_fare_cup with the status; a row without it is not final.
    expect(amounts({ ...base, status: 'completed', completed_at: '2026-12-26T10:00:00Z' })?.fixed).toBe(false);
    expect(amounts({ ...base, status: 'completed', final_fare_cup: 1600 })).toMatchObject({
      fixed: true,
      kind: 'cash',
      cashCup: 1600,
    });
  });

  it('before completion the estimate is the fare minus the discount, without the wait', () => {
    expect(amounts({ ...base, discount_amount_cup: 200 })?.cashCup).toBe(1344);
  });

  it('a ride support moved to disputed before it was charged: nothing to pay is certain', () => {
    expect(amounts({ ...base, status: 'disputed' })).toBeNull();
    // Disputed after it closed: the server already charged it.
    expect(amounts({ ...base, status: 'disputed', final_fare_cup: 1544 })).toMatchObject({ fixed: true, cashCup: 1544 });
  });

  it('a ride closed without a charge asks for nothing: a dispute from before it, settled later (00187, R1-03)', () => {
    for (const payment_method of ['cash', 'tricicoin', 'mixed', 'corporate']) {
      expect(amounts({ ...base, payment_method, status: 'completed', completed_at: null })).toBeNull();
    }
  });

  it('a discount that takes the whole fare keeps the method and the ~0: the wait can add to it (R1-05)', () => {
    const free = { ...base, discount_amount_cup: 1544 };
    const says = (ride: Parameters<typeof ridePaymentView>[0]) => {
      const { main } = texts(ridePaymentView(ride)!);
      return [main.key.replace('ride_payment.', ''), ...Object.values(main.values ?? {})];
    };
    expect(says(free)).toEqual(['before_cash', '~0 CUP']);
    expect(says({ ...free, status: 'arrived_at_destination' })).toEqual(['arrived_cash', '~0 CUP']);
    expect(says({ ...free, payment_method: 'tricicoin' })).toEqual(['before_tricicoin', '~0 TriciCoin']);
    expect(says({ ...free, payment_method: 'mixed', wallet_ratio: 0.5 })).toEqual(['before_mixed', '~0 CUP', '~0 TriciCoin']);
    expect(says({ ...free, payment_method: 'corporate' })).toEqual(['before_corporate', '~0 CUP']);
  });

  it('add_tip takes the tip from the balance: never in the cash nor the company figure', () => {
    const closed = { ...base, status: 'completed', final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 };
    expect(amounts(closed)).toMatchObject({ kind: 'cash', cashCup: 1544, walletTrc: 0, tipTrc: 100 });
    expect(amounts({ ...closed, payment_method: 'corporate' })).toMatchObject({ companyCup: 1544, tipTrc: 100 });
    // On a TriciCoin ride it is already in what came off the balance.
    expect(amounts({ ...closed, payment_method: 'tricicoin' })).toMatchObject({ walletTrc: 1644, tipTrc: 0 });
  });

  it('nothing to say for a canceled ride, an unknown method or a ride without a fare', () => {
    expect(amounts({ ...base, status: 'canceled' })).toBeNull();
    expect(amounts({ ...base, payment_method: 'stripe' })).toBeNull();
    expect(amounts({ ...base, payment_method: null })).toBeNull();
    expect(amounts({ ...base, estimated_fare_cup: 0 })).toBeNull();
  });

  it('reads the CUP number: before 00379 the TriciCoin fields held USD cents (TG-102)', () => {
    const old = { ...base, payment_method: 'tricicoin', final_fare_trc: 158 };
    expect(amounts(old)).toMatchObject({ kind: 'tricicoin', walletTrc: 1544 });
    expect(amounts({ ...old, payment_method: 'mixed', wallet_ratio: 0.6 })).toMatchObject({ walletTrc: 926, cashCup: 618 });
    expect(amounts({ ...old, status: 'completed', final_fare_cup: 1544, tip_amount: 100 })).toMatchObject({ walletTrc: 1644 });
  });

  it('mixed splits like complete_ride_and_pay, and clamps a bad ratio', () => {
    expect(amounts({ ...base, payment_method: 'mixed', wallet_ratio: 0.6 })).toMatchObject({ walletTrc: 926, cashCup: 618 });
    expect(amounts({ ...base, payment_method: 'mixed', wallet_ratio: null })).toMatchObject({ walletTrc: 0, cashCup: 1544 });
    expect(amounts({ ...base, payment_method: 'mixed', wallet_ratio: 3 })).toMatchObject({ walletTrc: 1544, cashCup: 0 });
  });

  it('a closed mixed ride reads the parts the server wrote, with the tip on the wallet side', () => {
    expect(
      amounts({
        ...base, status: 'completed', payment_method: 'mixed', final_fare_cup: 1544, final_fare_trc: 1544,
        wallet_amount_cup: 900, cash_amount_cup: 644, tip_amount: 50,
      }),
    ).toMatchObject({ fixed: true, kind: 'mixed', walletTrc: 950, cashCup: 644 });
  });

  it('a company ride: the company pays, the rider nothing', () => {
    expect(amounts({ ...base, payment_method: 'corporate' })).toMatchObject({ kind: 'corporate', companyCup: 1544, cashCup: 0, walletTrc: 0 });
  });

  it('a ride closed in cash says cash also while the row of an invite nobody accepted is still there', () => {
    const unanswered = { id: 's1', share_pct: 50, accepted_at: null, payment_status: 'pending' };
    const ride = { ...base, status: 'completed', payment_method: 'cash', is_split: true, final_fare_cup: 2500, final_fare_trc: 2500 };
    expect(amounts(ride, [unanswered])).toMatchObject({ kind: 'cash', cashCup: 2500, walletTrc: 0 });
    expect(amounts(ride, [unanswered])).toEqual(amounts(ride, []));
  });

  it('a closed split ride: the rider\'s own part, cash when an invitee\'s wallet fell short is theirs', () => {
    const view = amounts(
      {
        ...base, status: 'completed', payment_method: 'mixed', is_split: true,
        final_fare_cup: 1544, final_fare_trc: 1544, wallet_amount_cup: 1244, cash_amount_cup: 300,
      },
      [{ id: 's1', share_pct: 50, amount_trc: 772, payment_status: 'paid', accepted_at: '2026-12-01T10:00:00Z' }],
    );
    // The invitee paid all of their 772 from the wallet, so the 300 in cash is the rider's.
    expect(view).toMatchObject({ fixed: true, kind: 'mixed', cashCup: 300, walletTrc: 472 });
  });
});

describe('isChargedSplit', () => {
  it('an accepted or paid invite, never a pending one', () => {
    expect(isChargedSplit({ accepted_at: '2026-12-01T10:00:00Z', payment_status: 'pending' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'paid' })).toBe(true);
    expect(isChargedSplit({ accepted_at: null, payment_status: 'pending' })).toBe(false);
  });
});

describe('ridePaymentTexts (the line the app and the web say)', () => {
  const view = (ride: Record<string, unknown>) => ridePaymentView({ ...base, ...ride })!;

  it('on the way: the method with "~" and the estimate note', () => {
    expect(ridePaymentTexts(view({}), false)).toEqual({
      main: { key: 'ride_payment.before_cash', values: { amount: `~${formatCUP(1544)}` } },
      notes: [{ key: 'ride_payment.note_estimate' }],
    });
  });

  it('at the destination a passenger is told what to hand over; a delivery is not', () => {
    const arrived = view({ status: 'arrived_at_destination' });
    expect(texts(arrived).main.key).toBe('ride_payment.arrived_cash');
    expect(texts(arrived).notes).toEqual([{ key: 'ride_payment.note_estimate_end' }]);
    expect(texts(arrived, true).main.key).toBe('ride_payment.before_cash');
  });

  it('a mixed ride at the destination: the cash, then what the balance pays', () => {
    const said = texts(view({ status: 'arrived_at_destination', payment_method: 'mixed', wallet_ratio: 0.5 }));
    expect(said.main).toEqual({ key: 'ride_payment.arrived_mixed', values: { cash: `~${formatCUP(772)}`, wallet: `~${formatTRC(772)}` } });
    expect(said.notes.map((n) => n.key)).toEqual([
      'ride_payment.note_mixed_wallet',
      'ride_payment.note_wallet_short',
      'ride_payment.note_estimate_end',
    ]);
  });

  it('a closed cash ride with a tip from the balance: no "~", the tip apart', () => {
    expect(texts(view({ status: 'completed', final_fare_cup: 1544, final_fare_trc: 1544, tip_amount: 100 }))).toEqual({
      main: { key: 'ride_payment.closed_cash', values: { amount: formatCUP(1544) } },
      notes: [{ key: 'ride_payment.note_tip_wallet', values: { amount: formatTRC(100) } }],
    });
  });

  it('a mixed ride with nothing on one side reads as the other method', () => {
    expect(shownRidePaymentKind(view({ payment_method: 'mixed', wallet_ratio: 1 }))).toBe('tricicoin');
    expect(shownRidePaymentKind(view({ payment_method: 'mixed', wallet_ratio: 0 }))).toBe('cash');
  });
});

describe('ridePaymentView rounds the wallet part like the server (TG-109)', () => {
  it('ROUND(100 × 0.145) is 15 in Postgres; Math.round alone gives 14', () => {
    const v = amounts({ ...base, payment_method: 'mixed', estimated_fare_cup: 100, wallet_ratio: 0.145 })!;
    expect(v).toMatchObject({ walletTrc: 15, cashCup: 85 });
  });
});

// Codex, third round on #1474: a screen said an amount that nobody had confirmed.
describe('what is not known is not said', () => {
  const closed = { ...base, status: 'completed', completed_at: '2026-12-26T10:00:00Z', final_fare_cup: 1485, final_fare_trc: 1485 };
  const accepted = { id: 's1', share_pct: 50, amount_trc: null, payment_status: 'pending', accepted_at: '2026-12-26T09:50:00Z' };

  it("a company's shipment: never what the company was charged, only that it pays (00849, R1-01)", () => {
    const shipment = { ...closed, payment_method: 'corporate', ride_mode: 'cargo', estimated_fare_cup: 1185, tip_amount: 50 };
    expect(ridePaymentView(shipment)).toMatchObject({ company: UNKNOWN_FIGURE, tip: confirmedFigure(50) });
    expect(texts(ridePaymentView(shipment)!)).toEqual({
      main: { key: 'ride_payment.closed_corporate_no_amount' },
      notes: [{ key: 'ride_payment.note_tip_wallet', values: { amount: formatTRC(50) } }],
    });
    // Before the charge it is the estimate of any ride, and a passenger's ride is charged whole (00447).
    expect(ridePaymentView({ ...base, payment_method: 'corporate', ride_mode: 'cargo' })?.company).toEqual(estimatedFigure(1544));
    expect(ridePaymentView({ ...shipment, ride_mode: 'passenger' })?.company).toEqual(confirmedFigure(1485));
  });

  it('the accepted rows that were read lead over the mark of the ride (R1-02)', () => {
    const ride = { ...base, payment_method: 'tricicoin', is_split: false };
    expect(ridePaymentView(ride, [accepted])?.wallet).toEqual(estimatedFigure(772));
    expect(requesterShareFigure(ride, [accepted])).toEqual(estimatedFigure(772));
    const charged = { ...closed, payment_method: 'tricicoin', is_split: false };
    expect(ridePaymentView(charged, [{ ...accepted, payment_status: 'paid', amount_trc: 743 }])?.wallet).toEqual(confirmedFigure(742));
  });

  it('the invites of a split ride were not read, or one is not charged yet: no part', () => {
    const ride = { ...base, payment_method: 'tricicoin', is_split: true };
    expect(ridePaymentTexts(ridePaymentView(ride, null)!, false)).toBeNull();
    expect(requesterShareFigure(ride, null)).toEqual(UNKNOWN_FIGURE);
    for (const splits of [null, [accepted]]) {
      expect(ridePaymentTexts(ridePaymentView({ ...closed, payment_method: 'tricicoin', is_split: true }, splits)!, false)).toBeNull();
    }
    // Nobody shares a ride paid in cash, whatever its invites say.
    expect(ridePaymentView({ ...closed, is_split: true }, null)?.cash).toEqual(confirmedFigure(1485));
  });

  it.each([
    ['null', null, null], ['0 and 0', 0, 0], ['one of the two', 900, null], ['less than the fare', 900, 500], ['the tip counted as a part', 950, 585],
  ])('the two parts of a mixed ride that do not make the fare (%s): neither is said (R1-04)', (_name, wallet_amount_cup, cash_amount_cup) => {
    const ride = { ...closed, payment_method: 'mixed', wallet_ratio: 0.6, tip_amount: 50, wallet_amount_cup, cash_amount_cup };
    expect(ridePaymentView(ride)).toMatchObject({ cash: UNKNOWN_FIGURE, wallet: UNKNOWN_FIGURE });
    expect(ridePaymentTexts(ridePaymentView(ride)!, false)).toBeNull();
    // Nor whose the cash is, when an invitee settled.
    expect(ridePaymentView({ ...ride, is_split: true }, [{ ...accepted, payment_status: 'paid', amount_trc: 743 }])?.cash).toEqual(UNKNOWN_FIGURE);
  });
});
