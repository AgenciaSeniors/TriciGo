// ============================================================
// TriciGo — Payment failed email template
//
// Sent by trg_send_payment_failed_email (DB trigger on
// `payment_intents` AFTER UPDATE status='failed'): a wallet top-up.
//
// The provider can confirm a payment after a first failed notice (seen
// on 2026-05-23, 20 seconds later), so the text never says that nothing
// was charged nor asks to pay again at once. And payment_intents.user_id
// is who asked for the balance: in a top-up from abroad somebody else paid,
// and the top-up of a company goes to the wallet of the company, so the text
// names no wallet.
//
// Before this template existed the trigger posted
// `template: 'payment_failed'` which fell through to the legacy
// "template-as-HTML-string" path, so the user got an email whose
// body was the literal word "payment_failed". This template fixes it.
//
// data: { full_name, amount_cup, reason }
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, detailRow, greeting } from './_layout.ts';

export interface PaymentFailedData {
  full_name: string;
  /** Intent amount (integer). */
  amount_cup: number;
  /** Optional provider reason (may be empty). */
  reason: string;
}

export const paymentFailedSubject = 'No pudimos procesar tu pago — TriciGo';

export function paymentFailedHtml(data: PaymentFailedData): string {
  const reason = data.reason?.trim();

  const detailRows = [
    data.amount_cup > 0 ? detailRow('Monto', fmtCup(data.amount_cup), { strong: true }) : '',
    reason ? detailRow('Motivo', reason, { muted: true }) : '',
  ].filter(Boolean).join('\n');

  const detailTable = detailRows
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 0 0 8px;">${detailRows}</table>`
    : '';

  const body = `
    <p style="margin: 0 0 8px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${greeting(data.full_name)}
    </p>
    <p style="margin: 0 0 20px;">
      El pago de tu recarga no se completó, así que el saldo todavía no se
      acreditó. Si el pago se confirma después, se acredita solo.
    </p>
    ${detailTable}
    <p style="margin: 20px 0 0; font-family: ${FONT_STACK}; font-size: 14px; color: ${COLORS.text}; line-height: 1.6;">
      Antes de pagar otra vez, mira si el saldo ya llegó. Si la paga otra persona
      por ti, avísale. Si el banco muestra el cobro y el saldo no
      aparece, escríbenos.
    </p>
  `;

  return wrapHtml({
    preheader: 'El pago de tu recarga no se completó.',
    hero: {
      title: 'Recarga sin completar',
      subtitle: 'El saldo todavía no se acreditó.',
    },
    body,
    footerNote:
      '¿Necesitas ayuda con tu pago? Escríbenos a soporte@tricigo.com.',
  });
}

// ── Helpers (local so the template stays self-contained) ─────────

function fmtCup(n: number): string {
  return `${Math.round(n).toLocaleString('es-CU')} CUP`;
}
