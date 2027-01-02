import { describe, expect, it } from 'vitest';
import { driverDocumentRejectedHtml } from './driver_document_rejected.ts';
import { driverPayoutHtml } from './driver_payout.ts';
import { driverRejectedHtml } from './driver_rejected.ts';
import { driverSuspendedHtml } from './driver_suspended.ts';
import { giftReceivedHtml } from './gift_received.ts';
import { paymentFailedHtml } from './payment_failed.ts';
import { trustedContactRideCompletedHtml } from './trusted_contact_ride_completed.ts';
import { trustedContactRideStartedHtml } from './trusted_contact_ride_started.ts';

// The greeting of the templates that name the reader. Callers pass COALESCE(full_name, ''), and
// these templates used 'Hola' as the fallback *name*, so an account without a name read
// "Hola, Hola." ("Hola Hola," to a trusted contact, "Hola, Recibiste un regalo" for a gift).

/** The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;). */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    // A tag closed right before punctuation left a space there ("<strong>Ana</strong>." -> "Ana .").
    .replace(/ ([.,:;])/g, '$1');
}

const AT = '2026-12-04T12:00:00Z';

const TEMPLATES: Record<string, (name: string) => string> = {
  driver_rejected: (full_name) => driverRejectedHtml({ full_name }),
  driver_suspended: (full_name) => driverSuspendedHtml({ full_name }),
  driver_document_rejected: (full_name) =>
    driverDocumentRejectedHtml({ full_name, document_label: 'Licencia', reason_labels: [] }),
  payment_failed: (full_name) =>
    paymentFailedHtml({ full_name, amount_cup: 1000, reason: 'Tarjeta rechazada' } as Parameters<typeof paymentFailedHtml>[0]),
  driver_payout: (full_name) =>
    driverPayoutHtml({ full_name, amount_cup: 500, description: 'Pago', created_at: AT, new_balance_cup: 1500 } as Parameters<
      typeof driverPayoutHtml
    >[0]),
  gift_received: (full_name) =>
    giftReceivedHtml({ full_name, amount_cup: 500, from_name: 'Luis', note: '', created_at: AT, new_balance_cup: 1500 } as Parameters<
      typeof giftReceivedHtml
    >[0]),
  trusted_contact_ride_started: (contact_name) =>
    trustedContactRideStartedHtml({ contact_name, rider_name: 'Luis P.', share_url: 'https://tricigo.com/track/share/abc' }),
  trusted_contact_ride_completed: (contact_name) =>
    trustedContactRideCompletedHtml({ contact_name, rider_name: 'Luis P.' } as Parameters<typeof trustedContactRideCompletedHtml>[0]),
};

describe('greeting of the e-mails that name the reader', () => {
  for (const [template, render] of Object.entries(TEMPLATES)) {
    describe(template, () => {
      it('greets by name', () => {
        expect(text(render('Ana'))).toMatch(/Hola,? Ana[.,:]/);
      });

      for (const empty of ['', '   ']) {
        it(`says only "Hola" without a name (${JSON.stringify(empty)})`, () => {
          const html = render(empty);
          const body = text(html);
          expect(body).not.toMatch(/Hola,? Hola/);
          expect(body).toMatch(/Hola[.,:]/);
          // No "Hola, ." around an empty or blank name.
          expect(body).not.toMatch(/Hola,[.,:]/);
          expect(html).not.toMatch(/<strong>\s*<\/strong>/);
        });
      }
    });
  }

  it('the gift e-mail does not glue its first sentence to the greeting', () => {
    expect(text(giftReceivedHtml({ full_name: '', amount_cup: 500, from_name: '', note: '', created_at: AT, new_balance_cup: 1500 } as Parameters<typeof giftReceivedHtml>[0]))).not.toMatch(
      /Hola, Recibiste/,
    );
    expect(text(TEMPLATES.gift_received!('Ana'))).not.toMatch(/Ana, Luis te/);
    expect(text(TEMPLATES.gift_received!('Ana'))).toContain('Luis te envió un regalo');
  });
});
