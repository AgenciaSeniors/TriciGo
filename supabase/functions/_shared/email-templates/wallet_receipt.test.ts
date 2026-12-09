import { describe, expect, it } from 'vitest';
import { walletReceiptHtml, type WalletReceiptData } from './wallet_receipt.ts';

// The recharge fee is 3 % with a $0.50 minimum (or the intent's fee_usd), so the e-mails do not
// print a fixed "(3%)". A diaspora recharge is paid by someone else: the recipient's copy does
// not say "tu tarjeta".

/** The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;). */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

const BASE: WalletReceiptData = {
  audience: 'user',
  receiptNo: 'TG-2026-000001',
  dateLabel: '4 de diciembre de 2026, 12:00',
  user: { full_name: 'Ana Test', email: 'ana@example.test', id: 'user-1' },
  // A small recharge: the $0.50 minimum, not 3 %.
  amounts: { usdRequested: 5, feeUsd: 0.5, usdCharged: 5.5, tcCredited: 2000, exchangeRate: 400 },
};

describe('wallet_receipt', () => {
  it('names the fee without a fixed percentage, in every copy', () => {
    for (const audience of ['user', 'payer', 'admin'] as const) {
      const body = text(walletReceiptHtml({ ...BASE, audience, payerName: audience === 'payer' ? 'Luis' : null }));
      expect(body).toContain('Comisión de servicio');
      expect(body).not.toContain('(3%)');
    }
  });

  it("tells whoever recharged their own wallet that it was their card", () => {
    expect(text(walletReceiptHtml(BASE))).toContain('Cargo total a tu tarjeta');
  });

  it('does not tell the recipient of a diaspora recharge that it was their card', () => {
    const body = text(walletReceiptHtml({ ...BASE, payerName: 'Luis' }));
    expect(body).toContain('Luis');
    expect(body).toContain('Cargo total a la tarjeta');
    expect(body).not.toContain('tu tarjeta');
  });

  // The Stripe recharges from before 2026-06-27 kept no payer name.
  it('does not take the recipient for the payer when the payer has no name', () => {
    const body = text(walletReceiptHtml({ ...BASE, paidByOther: true, payerName: null }));
    expect(body).toContain('Te recargaron la billetera.');
    expect(body).not.toContain('Recibimos tu pago');
    expect(body).not.toContain('Recargado por');
    expect(body).toContain('Cargo total a la tarjeta');
    expect(body).not.toContain('tu tarjeta');
  });

  it("tells the payer it was their card", () => {
    expect(text(walletReceiptHtml({ ...BASE, audience: 'payer', payerName: 'Luis' }))).toContain('Cargo total a tu tarjeta');
  });
});
