import { describe, expect, it } from 'vitest';
import { deliveryReceiptCustomerHtml } from './delivery_receipt_customer.ts';
import { driverPayoutHtml } from './driver_payout.ts';
import { firstRideCelebrationHtml } from './first_ride_celebration.ts';
import { giftReceivedHtml } from './gift_received.ts';
import { newDeviceLoginHtml } from './new_device_login.ts';
import { paymentFailedHtml } from './payment_failed.ts';
import { trustedContactRideStartedHtml } from './trusted_contact_ride_started.ts';
import { walletReceiptHtml, type WalletReceiptData } from './wallet_receipt.ts';
import { winBackHtml } from './win_back.ts';

// What these e-mails say has to be true (TG-3, docs/emails-and-sms-inventory.md, section D).

/** The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;). */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/\s+/g, ' ')
    .replace(/ ([.,:;!])/g, '$1');
}

describe('payment_failed', () => {
  const html = text(paymentFailedHtml({ full_name: 'Ana', amount_cup: 9800, reason: '' }));

  it('does not promise that nothing was charged: a payment can be confirmed after a first failure', () => {
    expect(html).not.toMatch(/ningún cargo/);
    expect(html).toContain('Si el pago se confirma después, se acredita solo.');
  });

  it('does not ask to pay again before looking at the balance', () => {
    expect(html).not.toMatch(/volver a intentarlo|reintentar/i);
    expect(html).toContain('Antes de pagar otra vez, mira si el saldo ya llegó.');
  });

  it('names no wallet: the top-up of a company goes to the one of the company', () => {
    expect(html).not.toMatch(/tu billetera/);
  });

  it('is also right for who gets a top-up that somebody else pays', () => {
    expect(html).not.toMatch(/tu tarjeta/);
    expect(html).toContain('Si la paga otra persona por ti, avísale.');
  });

  it('says how much and where to write', () => {
    expect(html).toContain('9,800 CUP');
    expect(html).toContain('soporte@tricigo.com');
  });
});

describe('trusted_contact_ride_started', () => {
  const html = text(trustedContactRideStartedHtml({
    contact_name: 'Rosa', rider_name: 'Ana P.', share_url: 'https://tricigo.com/track/share/abc',
  }));

  it('goes out when a driver accepts, so the ride has not started', () => {
    expect(html).toContain('Ana P. pidió un viaje con TriciGo');
    expect(html).not.toMatch(/inició un viaje|está viajando/);
  });

  it('says what the link does when the ride ends', () => {
    expect(html).toContain('el enlace deja de mostrar el viaje cuando termina');
  });
});

describe('win_back', () => {
  const html = text(winBackHtml({ full_name: 'Ana', days_since_last_ride: 9 }));

  it('claims no service in every province and no short waits', () => {
    expect(html).not.toMatch(/provincias|Santiago|Camagüey|sin esperas/i);
    expect(html).toContain('Ya pasaron 9 días desde tu último viaje.');
  });

  it('greets an account without a name', () => {
    expect(text(winBackHtml({ full_name: null, days_since_last_ride: 1 }))).not.toMatch(/amigo/);
  });
});

describe('first_ride_celebration', () => {
  it('reads as Spanish and its button books a ride', () => {
    const raw = firstRideCelebrationHtml({ full_name: 'Ana' });
    expect(text(raw)).toContain('¡Gracias por tu primer viaje, Ana!');
    expect(text(raw)).not.toMatch(/pasada|tips/);
    expect(raw).toMatch(/href="[^"]*\/book"/);
  });

  it('thanks an account without a name', () => {
    expect(text(firstRideCelebrationHtml({ full_name: '' }))).toContain('¡Gracias por tu primer viaje!');
    expect(text(firstRideCelebrationHtml({ full_name: '' }))).not.toContain('pasajero');
  });
});

describe('new_device_login', () => {
  it('asks only for steps that exist: nobody has a TriciGo password', () => {
    const html = text(newDeviceLoginHtml({ email: 'ana@example.com', date: '23 de diciembre' }));
    expect(html).not.toMatch(/Restablece tu contraseña|pantalla de inicio de sesión/);
    expect(html).toContain('Cierra sesión en todos tus dispositivos desde tu perfil.');
    expect(html).toContain('Si entras con Google, Apple o tu correo, cambia la contraseña de esa cuenta.');
  });

  it('does not forbid an answer that support receives (reply_to)', () => {
    const html = text(newDeviceLoginHtml({ email: 'ana@example.com', date: '23 de diciembre', ip: '10.0.0.1', device: 'Pixel', os: 'Android' } as Parameters<typeof newDeviceLoginHtml>[0]));
    expect(html).not.toMatch(/No respondas/);
    expect(html).toContain('soporte@tricigo.com');
  });
});

// "10.000" is ten thousand in Spain and ten in Cuba. The apps write 10,000 (formatCUP, formatTRC).
describe('the amounts are written as in the apps', () => {
  const at = '2026-12-23T12:00:00Z';
  it.each([
    ['payment_failed', paymentFailedHtml({ full_name: 'Ana', amount_cup: 10000, reason: '' }), '10,000 CUP'],
    ['driver_payout', driverPayoutHtml({ full_name: 'Ana', amount_cup: 10000, description: '', created_at: at, new_balance_cup: 25000 }), '10,000 TriciCoin'],
    ['gift_received', giftReceivedHtml({ full_name: 'Ana', amount_cup: 10000, from_name: 'Luis', note: '', created_at: at, new_balance_cup: 25000 }), '10,000 TriciCoin'],
    ['delivery_receipt_customer', deliveryReceiptCustomerHtml({
      completed_at: at, pickup_address: 'Calle 23', dropoff_address: 'Calle L', driver_name: 'Luis', recipient_name: 'Rosa', package_category: 'food', final_fare: 10000,
    }), '10,000 CUP'],
    ['wallet_receipt', walletReceiptHtml({
      audience: 'user', receiptNo: 'TG-2026-000001', dateLabel: '23 de diciembre de 2026', user: { full_name: 'Ana', email: 'ana@example.test', id: 'user-1' },
      amounts: { usdRequested: 20, feeUsd: 0.6, usdCharged: 20.6, tcCredited: 10000, exchangeRate: 500 },
    } as WalletReceiptData), '10,000 TriciCoin'],
  ])('%s', (_name, html, amount) => {
    expect(text(html)).toContain(amount);
    expect(text(html)).not.toMatch(/\d\.000\b/);
  });
});
