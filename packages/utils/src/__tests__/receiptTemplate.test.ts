import { readFileSync } from 'node:fs';
import { describe, it, expect } from 'vitest';
import { PAID_FARE_RIDES, readCup, type FareRideCase } from '../../../screen-test/src/fareRides';
import {
  DRIVER_FARE_WORDS,
  driverFare,
  FARE_WORDS,
  RECEIPT_PAYMENT_NAMES,
  RECEIPT_SERVICE_NAMES,
  receiptPayment,
  rideFareBreakdown,
  rideFareRecord,
} from '../farePresentation';
import {
  generateReceiptHTML,
  type DriverReceiptData,
  type PassengerReceiptData,
} from '../receipt-template';
import { pricingClock } from '../fareCalculator';
import { cubaTimeZone } from '../date';

const base = {
  receiptNo: 'TR-2026-ABCDEF12',
  rideId: 'ride-1',
  date: '2026-12-08T12:00:00Z',
  stops: [] as string[],
  serviceType: 'triciclo_basico',
  distanceM: 2400,
  durationS: 600,
  paymentMethod: 'cash',
  exchangeRateUsdCup: null,
};

const passenger: PassengerReceiptData = {
  ...base,
  variant: 'passenger',
  // A ride address is free text: typed by the rider or copied from a POI name
  // (OSM, Overture, Foursquare, Google), e.g. "Viazul Santa Clara -> Varadero".
  pickupAddress: 'Calle 23 <img src=x onerror="alert(1)">',
  dropoffAddress: 'Viazul Santa Clara -> Varadero',
  stops: ['Parada <b>uno</b>'],
  driverName: 'Juan <script>alert(2)</script>',
  vehiclePlate: 'P<i>123</i>',
  fare: rideFareBreakdown({ status: 'completed', final_fare_cup: 1000, estimated_fare_cup: 1000 }, null),
  paid: null,
};

/** The receipt as a person reads it: one line per row, without the markup. */
function rows(html: string): string[][] {
  return [...html.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(([tr]) =>
    [...tr.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map(([, cell]) => cell!.trim()));
}

function passengerReceipt({ ride, snapshots, stops }: FareRideCase): PassengerReceiptData {
  const bookedAt = ride.is_scheduled ? null : pricingClock(new Date(ride.created_at), cubaTimeZone(ride.created_at)).hhmm;
  return {
    ...base,
    variant: 'passenger',
    date: ride.completed_at!,
    pickupAddress: ride.pickup_address,
    dropoffAddress: ride.dropoff_address,
    stops: stops.map((s) => s.address),
    serviceType: ride.service_type,
    paymentMethod: ride.payment_method,
    exchangeRateUsdCup: ride.exchange_rate_usd_cup,
    driverName: null,
    vehiclePlate: null,
    fare: rideFareBreakdown(ride, rideFareRecord({ snapshots, raiseCup: ride.fare_raise_cup, hasStops: stops.length > 0, bookedAt })),
    paid: ride.payment_method === 'mixed' ? { walletCup: ride.wallet_amount_cup!, cashCup: ride.cash_amount_cup! } : null,
  };
}

function driverReceipt({ ride, snapshots, driver }: FareRideCase): DriverReceiptData {
  const final = snapshots.find((s) => s.snapshot_type === 'final')!;
  return {
    ...base,
    variant: 'driver',
    paid: ride.payment_method === 'mixed' ? { walletCup: ride.wallet_amount_cup!, cashCup: ride.cash_amount_cup! } : null,
    pickupAddress: ride.pickup_address,
    dropoffAddress: ride.dropoff_address,
    passengerName: 'Ana P.',
    paymentMethod: ride.payment_method,
    fare: driverFare(ride, { commissionCup: final.commission_amount, commissionRate: final.commission_rate, subsidyCup: driver!.subsidyCup }),
  };
}

describe.each(PAID_FARE_RIDES)('the PDF receipt of a ride $name (TG-36)', (ride) => {
  it('prints the lines the screens say, and they add up', () => {
    const html = generateReceiptHTML(passengerReceipt(ride));
    const printed = rows(html);
    for (const line of ride.lines) expect(printed).toContainEqual(line);
    expect(printed).toContainEqual(['Total cobrado', ride.total]);
    for (const reason of ride.reasons) expect(html).toContain(`>${reason}</p>`);
    // Nothing else is a price: the rows between the title and the total are exactly the lines.
    const fareTable = html.slice(html.indexOf(FARE_WORDS.es.title), html.indexOf('Total cobrado'));
    expect(rows(`${fareTable}`)).toEqual(ride.lines);
    expect(rows(fareTable).reduce((sum, [, amount]) => sum + readCup(amount!), 0)).toBe(readCup(ride.total!));
  });

  it('the driver receipt says what is left, with the promotion subsidy', () => {
    const printed = rows(generateReceiptHTML(driverReceipt(ride)));
    expect(printed).toContainEqual(['Tarifa total', ride.driver!.fare]);
    expect(printed).toContainEqual(ride.driver!.commission);
    if (ride.driver!.tip) expect(printed).toContainEqual(['Propina', ride.driver!.tip]);
    expect(printed).toContainEqual(['Te quedas con', ride.driver!.keeps]);
    const subsidy = printed.find(([label]) => label === 'Subsidio de la promoción');
    expect(subsidy ? readCup(subsidy[1]!) : 0).toBe(ride.driver!.subsidyCup);
  });
});

describe('generateReceiptHTML', () => {
  const everything = PAID_FARE_RIDES.find((r) => r.name.startsWith('stop, raise'))!;

  it.each([
    { language: 'en', lines: ['Trip fare', 'Stops surcharge', 'Offer increase (+20%)', 'Discount', 'Waiting charge (7 min)', 'Tip'], total: 'Total charged', keeps: 'You keep', method: 'TriciCoin', service: 'Car' },
    { language: 'pt-BR', lines: ['Tarifa da viagem', 'Acréscimo por paradas', 'Aumento da oferta (+20 %)', 'Desconto', 'Taxa de espera (7 min)', 'Gorjeta'], total: 'Total cobrado', keeps: 'Você fica com', method: 'TriciCoin', service: 'Carro' },
  ])('is written in the language of the app ($language)', ({ language, lines, total, keeps, method, service }) => {
    const html = generateReceiptHTML(passengerReceipt(everything), language);
    const labels = rows(html).map(([label]) => label);
    expect(labels).toEqual(expect.arrayContaining([...lines, total]));
    expect(rows(html).map(([, value]) => value)).toEqual(expect.arrayContaining([method, service]));
    // No Spanish left in it: the addresses and the brand line are the only untranslated text.
    expect(html).not.toMatch(/Tarifa del viaje|Recargo por|Descuento<|Propina|Fecha|Conductor|Recogida|Método de pago</);
    expect(rows(generateReceiptHTML(driverReceipt(everything), language)).map(([label]) => label)).toContain(keeps);
  });

  it('any other language prints Spanish', () => {
    expect(generateReceiptHTML(passengerReceipt(everything), 'gn')).toBe(generateReceiptHTML(passengerReceipt(everything), 'es'));
    expect(generateReceiptHTML(passengerReceipt(everything), undefined)).toBe(generateReceiptHTML(passengerReceipt(everything), 'es'));
  });

  it('never prints a slug: the service and the payment have a name', () => {
    for (const ride of PAID_FARE_RIDES) {
      const text = rows(generateReceiptHTML(passengerReceipt(ride))).flat().join(' ');
      expect(text).not.toMatch(/[a-z]+_[a-z]+/);
      expect(text).not.toMatch(/\b(cash|mixed|corporate|tricicoin)\b/);
    }
  });

  it('a mixed payment says what came from the wallet and what was cash', () => {
    const mixed = PAID_FARE_RIDES.find((r) => r.ride.payment_method === 'mixed')!;
    expect(rows(generateReceiptHTML(passengerReceipt(mixed)))).toContainEqual(['Método de pago', 'Mixto: 750 CUP con TriciCoin + 750 CUP en efectivo']);
  });

  it('a cash ride names no TriciCoin amount', () => {
    const cash = PAID_FARE_RIDES.find((r) => r.ride.payment_method === 'cash')!;
    expect(generateReceiptHTML(passengerReceipt(cash))).not.toContain('TriciCoin');
  });

  it('without the commission it does not invent what the driver keeps', () => {
    const data = driverReceipt(everything);
    const html = generateReceiptHTML({ ...data, fare: driverFare(everything.ride, { commissionCup: null, commissionRate: null, subsidyCup: 0 }) });
    expect(html).not.toContain('Te quedas con');
    expect(html).not.toMatch(/Comisi[oó]n/);
    expect(html).toContain('Tarifa total');
  });

  it('prints the passenger receipt text without turning it into markup', () => {
    const html = generateReceiptHTML(passenger);
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<b>uno');
    expect(html).not.toContain('<i>123');
    expect(html).toContain('Calle 23 &lt;img src=x onerror=&quot;alert(1)&quot;&gt;');
    expect(html).toContain('Viazul Santa Clara -&gt; Varadero');
    expect(html).toContain('Juan &lt;script&gt;');
  });

  it('a zone name is text too', () => {
    const fare = { ...passenger.fare, reasons: { ...passenger.fare.reasons, zone: 'Zona <img src=x>' } };
    expect(generateReceiptHTML({ ...passenger, fare })).toContain('Zona &lt;img src=x&gt;');
  });

  it('prints the driver receipt text without turning it into markup', () => {
    const driver: DriverReceiptData = {
      ...base,
      variant: 'driver',
      paid: null,
      pickupAddress: 'Origen <svg onload=alert(1)>',
      dropoffAddress: 'Destino',
      passengerName: 'Ana <a href="https://evil.example">aquí</a>',
      paymentMethod: 'Efectivo <u>x</u>',
      fare: driverFare({ final_fare_cup: 1000 }, { commissionCup: 150, commissionRate: 0.15, subsidyCup: 0 }),
    };
    const html = generateReceiptHTML(driver);
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('<a href');
    expect(html).not.toContain('<u>');
    expect(html).toContain('Ana &lt;a href=&quot;https://evil.example&quot;&gt;');
  });

  it('keeps its own markup', () => {
    const html = generateReceiptHTML(passenger);
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).toContain('<table');
    expect(html).toContain('TR-2026-ABCDEF12');
  });
});

describe('the names on the receipt are the ones on the screens', () => {
  const locale = (language: string, file: string) =>
    JSON.parse(readFileSync(new URL(`../../../i18n/src/locales/${language}/${file}.json`, import.meta.url), 'utf8'));

  it.each(['es', 'en', 'pt'] as const)('%s', (language) => {
    const rider = locale(language, 'rider');
    expect(RECEIPT_SERVICE_NAMES[language]).toEqual(rider.service_type);
    const { cash, tricicoin, mixed, corporate_account: corporate, stripe } = rider.payment;
    expect(RECEIPT_PAYMENT_NAMES[language]).toEqual({ cash, tricicoin, mixed, corporate, stripe });
    // "Pagado: 750 CUP con TriciCoin + 250 CUP en efectivo" on the screens.
    const screen = rider.ride.paid_mixed.replace('{{wallet}}', '750 CUP').replace('{{cash}}', '250 CUP');
    expect(screen.split(': ')[1]).toBe(receiptPayment(language, 'mixed', { walletCup: 750, cashCup: 250 }).split(': ')[1]);
    expect(locale(language, 'driver').trip).toMatchObject(DRIVER_FARE_WORDS[language]);
  });
});
