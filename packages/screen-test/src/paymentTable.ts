/**
 * TG-109: every way to pay a ride, with what the rider and the driver read at each moment.
 *
 * An amount on a screen is one of three things: confirmed by the server (as it is), estimated (with
 * "~") or not known, and then it is not said. ridePayment.ts and driverPayment.ts decide which; the
 * paymentTable screen test of each app and of the web draws the real screens for these same rides.
 * The amounts are the server's (complete_ride_and_pay, 00447, 00537, 00637, 00849) and the texts are
 * written by hand, never taken from the code under test. A new way to pay is a new case here. Two
 * cases are not rows the server leaves today, but what a screen can have: an old mixed ride without
 * its parts, and a read that came back without the commission.
 */

/** What the driver reads. Null: that figure is not said. */
export interface DriverReads {
  cash: string | null;
  commission: string | null;
  net: string | null;
}

export interface PaymentCase {
  name: string;
  /** The columns of the ride that make the case, over PAYMENT_RIDE. */
  ride: Record<string, unknown>;
  /** What the charge leaves on the row. */
  charged: Record<string, unknown>;
  /** The invites, before the charge and after it. 'unread': they cannot be read. */
  splits?: { open: Record<string, unknown>[] | 'unread'; charged: Record<string, unknown>[] | 'unread' };
  /** What the server recorded for the driver. The commission is null when there is no final snapshot. */
  recorded: { commission: number | null; subsidy: number };
  /** A shipment of the business pilot: the share the server says once the driver has it. */
  driverShare?: number;
  /** The payment line: searching and on the way, at the destination and closed. Null: there is no line. */
  rider: {
    way: string | null;
    arrived: string | null;
    closed: string | null;
    /** The app's close also has a card with each person's part of a split: the rider's, in CUP. */
    appCard?: string;
  };
  driver: {
    /** The offer card. `fare`: it can say no more than the fare. `promo`: what TriciGo adds for a discount. */
    offer: (DriverReads & { promo?: string }) | { fare: string };
    /** The trip screen, and "¿Terminaste el viaje?", which a shipment does not have. */
    trip: DriverReads;
    closed: DriverReads;
  };
}

/** A passenger ride of 2,600 CUP in cash. */
export const PAYMENT_RIDE = {
  payment_method: 'cash',
  ride_mode: 'passenger',
  service_type: 'moto_standard',
  corporate_account_id: null,
  estimated_fare_cup: 2600,
  estimated_fare_trc: 2600,
  discount_amount_cup: 0,
  shared_ride_discount_cup: 0,
  partner_discount_cup: 0,
  promo_code_id: null,
  final_fare_cup: null,
  final_fare_trc: null,
  tip_amount: 0,
  wait_time_charge_cup: 0,
  wait_time_minutes: 0,
  wallet_ratio: null,
  wallet_amount_cup: 0,
  cash_amount_cup: 0,
  is_split: false,
} as const;

const COMPANY = '77777777-7777-4777-8777-777777777777';
const fare = (cup: number) => ({ final_fare_cup: cup, final_fare_trc: cup });
const invitee = (over: Record<string, unknown> = {}) => ({
  id: '99999999-9999-4999-8999-999999999999', user_id: '88888888-8888-4888-8888-888888888888', share_pct: 50,
  amount_trc: null, payment_status: 'pending', accepted_at: '2026-12-26T10:00:00Z', created_at: '2026-12-26T09:59:00Z', ...over,
});

export const PAYMENT_CASES: PaymentCase[] = [
  {
    name: 'cash, and the driver waited',
    ride: {},
    charged: { ...fare(2900), wait_time_charge_cup: 300, wait_time_minutes: 6 },
    recorded: { commission: 435, subsidy: 0 },
    rider: {
      way: 'Pago en efectivo: ~2,600 CUP',
      arrived: 'Paga ~2,600 CUP en efectivo',
      closed: 'Pago en efectivo al conductor: 2,900 CUP',
    },
    driver: {
      offer: { cash: '~2,600 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      trip: { cash: '~2,600 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      closed: { cash: '2,900 CUP', commission: '435 CUP', net: '2,465 CUP' },
    },
  },
  {
    name: 'cash, and the commission of the charge is not on the server yet',
    ride: {},
    charged: fare(2600),
    recorded: { commission: null, subsidy: 0 },
    rider: {
      way: 'Pago en efectivo: ~2,600 CUP',
      arrived: 'Paga ~2,600 CUP en efectivo',
      closed: 'Pago en efectivo al conductor: 2,600 CUP',
    },
    driver: {
      offer: { cash: '~2,600 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      trip: { cash: '~2,600 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      closed: { cash: '2,600 CUP', commission: null, net: null },
    },
  },
  {
    name: 'TriciCoin',
    ride: { payment_method: 'tricicoin' },
    charged: fare(2600),
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~2,600 TriciCoin',
      arrived: 'Se cobra ~2,600 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 2,600 TriciCoin',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '0 CUP', commission: '390 TriciCoin', net: '2,210 TriciCoin' },
    },
  },
  {
    name: 'TriciCoin, and the balance falls short (00637)',
    ride: { payment_method: 'tricicoin' },
    charged: { ...fare(2600), payment_method: 'mixed', wallet_ratio: 1, wallet_amount_cup: 800, cash_amount_cup: 1800 },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~2,600 TriciCoin',
      arrived: 'Se cobra ~2,600 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 800 TriciCoin · En efectivo al conductor: 1,800 CUP',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '1,800 CUP', commission: '390 CUP', net: '2,210 CUP' },
    },
  },
  {
    name: 'mixed',
    ride: { payment_method: 'mixed', wallet_ratio: 0.4 },
    charged: { ...fare(2600), wallet_amount_cup: 1040, cash_amount_cup: 1560 },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago mixto: ~1,040 TriciCoin de tu saldo y ~1,560 CUP en efectivo',
      arrived: 'Paga ~1,560 CUP en efectivo',
      closed: 'Cobrado de tu saldo: 1,040 TriciCoin · En efectivo al conductor: 1,560 CUP',
    },
    driver: {
      offer: { cash: '~1,560 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      trip: { cash: '~1,560 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      closed: { cash: '1,560 CUP', commission: '390 CUP', net: '2,210 CUP' },
    },
  },
  {
    name: 'mixed, and its two parts are not on the row',
    ride: { payment_method: 'mixed', wallet_ratio: 0.4 },
    charged: { ...fare(2600), wallet_amount_cup: 0, cash_amount_cup: 0 },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago mixto: ~1,040 TriciCoin de tu saldo y ~1,560 CUP en efectivo',
      arrived: 'Paga ~1,560 CUP en efectivo',
      closed: null,
    },
    driver: {
      offer: { cash: '~1,560 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      trip: { cash: '~1,560 CUP', commission: '~390 CUP', net: '~2,210 CUP' },
      closed: { cash: null, commission: '390 CUP', net: '2,210 CUP' },
    },
  },
  {
    name: 'split with one person who accepted',
    ride: { payment_method: 'tricicoin', is_split: true },
    charged: fare(2600),
    splits: { open: [invitee()], charged: [invitee({ payment_status: 'paid', amount_trc: 1300 })] },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~1,300 TriciCoin',
      arrived: 'Se cobra ~1,300 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 1,300 TriciCoin',
      appCard: 'Tu parte1,300 CUP',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '0 CUP', commission: '390 TriciCoin', net: '2,210 TriciCoin' },
    },
  },
  {
    // The ride was read before the invite marked it; the accepted row was read after. The row leads.
    // The read that brings the charge brings the mark too.
    name: 'split, and the mark of the ride is older than its invites',
    ride: { payment_method: 'tricicoin', is_split: false },
    charged: { ...fare(2600), is_split: true },
    splits: { open: [invitee()], charged: [invitee({ payment_status: 'paid', amount_trc: 1300 })] },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~1,300 TriciCoin',
      arrived: 'Se cobra ~1,300 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 1,300 TriciCoin',
      appCard: 'Tu parte1,300 CUP',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '0 CUP', commission: '390 TriciCoin', net: '2,210 TriciCoin' },
    },
  },
  {
    // The invitee's wallet was empty: their half is cash and the ride ends as mixed (00637). Whoever asked
    // for it paid their own half from the wallet, and that is what they read.
    name: 'split, and the invitee had no balance',
    ride: { payment_method: 'tricicoin', is_split: true },
    charged: { ...fare(2600), payment_method: 'mixed', wallet_amount_cup: 1300, cash_amount_cup: 1300 },
    splits: { open: [invitee()], charged: [invitee({ payment_status: 'paid', amount_trc: 0 })] },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~1,300 TriciCoin',
      arrived: 'Se cobra ~1,300 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 1,300 TriciCoin',
      appCard: 'Tu parte1,300 CUP',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '1,300 CUP', commission: '390 CUP', net: '2,210 CUP' },
    },
  },
  {
    // The other way round: the invitee paid their half, and whoever asked had 400 for theirs.
    name: 'split, and whoever asked had less than their half',
    ride: { payment_method: 'tricicoin', is_split: true },
    charged: { ...fare(2600), payment_method: 'mixed', wallet_amount_cup: 1700, cash_amount_cup: 900 },
    splits: { open: [invitee()], charged: [invitee({ payment_status: 'paid', amount_trc: 1300 })] },
    recorded: { commission: 390, subsidy: 0 },
    rider: {
      way: 'Pago con tu saldo: ~1,300 TriciCoin',
      arrived: 'Se cobra ~1,300 TriciCoin de tu saldo',
      closed: 'Cobrado de tu saldo: 400 TriciCoin · En efectivo al conductor: 900 CUP',
      appCard: 'Tu parte1,300 CUP',
    },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '900 CUP', commission: '390 CUP', net: '2,210 CUP' },
    },
  },
  {
    name: 'split, and the invites cannot be read',
    ride: { payment_method: 'tricicoin', is_split: true },
    charged: fare(2600),
    splits: { open: 'unread', charged: 'unread' },
    recorded: { commission: 390, subsidy: 0 },
    rider: { way: null, arrived: null, closed: null },
    driver: {
      offer: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      trip: { cash: '~0 CUP', commission: '~390 TriciCoin', net: '~2,210 TriciCoin' },
      closed: { cash: '0 CUP', commission: '390 TriciCoin', net: '2,210 TriciCoin' },
    },
  },
  {
    // A company at 10 %: the driver keeps the same 2,210 and the fare comes down to 2,470 (00537).
    name: 'a company pays, with its own rate',
    ride: { payment_method: 'corporate', corporate_account_id: COMPANY },
    charged: fare(2470),
    recorded: { commission: 260, subsidy: 0 },
    rider: {
      way: 'Lo paga tu empresa: ~2,600 CUP',
      arrived: 'No pagas nada: lo paga tu empresa (~2,600 CUP)',
      closed: 'Cobrado a tu empresa: 2,470 CUP',
    },
    driver: {
      offer: { cash: '0 CUP', commission: null, net: '~2,210 TriciCoin' },
      trip: { cash: '0 CUP', commission: null, net: '~2,210 TriciCoin' },
      closed: { cash: '0 CUP', commission: '260 TriciCoin', net: '2,210 TriciCoin' },
    },
  },
  {
    name: 'a company ride the rider pays in cash, with the rate of the company',
    ride: { corporate_account_id: COMPANY },
    charged: fare(2470),
    recorded: { commission: 260, subsidy: 0 },
    rider: {
      way: 'Pago en efectivo: ~2,600 CUP',
      arrived: 'Paga ~2,600 CUP en efectivo',
      closed: 'Pago en efectivo al conductor: 2,470 CUP',
    },
    driver: {
      offer: { cash: '~2,600 CUP', commission: null, net: '~2,210 CUP' },
      trip: { cash: '~2,600 CUP', commission: null, net: '~2,210 CUP' },
      closed: { cash: '2,470 CUP', commission: '260 CUP', net: '2,210 CUP' },
    },
  },
  {
    // 1,185 reserved and 300 of wait: the company is charged 1,185 and the rest waits for it (00849, S6).
    name: 'a shipment of the business pilot, and the driver waited at the shop',
    ride: { payment_method: 'corporate', ride_mode: 'cargo', corporate_account_id: COMPANY, estimated_fare_cup: 1185, estimated_fare_trc: 1185 },
    charged: { ...fare(1485), wait_time_charge_cup: 300, wait_time_minutes: 6 },
    recorded: { commission: 223, subsidy: 0 },
    driverShare: 1007,
    rider: {
      way: 'Lo paga tu empresa: ~1,185 CUP',
      arrived: 'Lo paga tu empresa: ~1,185 CUP',
      closed: 'Lo paga tu empresa',
    },
    driver: {
      offer: { fare: '~1,185 TriciCoin' },
      trip: { cash: '0 CUP', commission: null, net: '~1,007 TriciCoin' },
      closed: { cash: '0 CUP', commission: '223 TriciCoin', net: '1,262 TriciCoin' },
    },
  },
  {
    // The rider pays 1,950; TriciGo pays the driver 553 of the 650, the rest is its own commission.
    name: 'cash with a promotion',
    ride: { discount_amount_cup: 650, promo_code_id: 'a1000000-0000-0000-0000-000000000001' },
    charged: fare(1950),
    recorded: { commission: 293, subsidy: 553 },
    rider: {
      way: 'Pago en efectivo: ~1,950 CUP',
      arrived: 'Paga ~1,950 CUP en efectivo',
      closed: 'Pago en efectivo al conductor: 1,950 CUP',
    },
    driver: {
      offer: { cash: '~1,950 CUP', commission: '~293 CUP', net: '~2,210 CUP', promo: '+~553 CUP de promoción, los paga TriciGo' },
      trip: { cash: '~1,950 CUP', commission: '~293 CUP', net: '~2,210 CUP' },
      closed: { cash: '1,950 CUP', commission: '293 CUP', net: '2,210 CUP' },
    },
  },
];
