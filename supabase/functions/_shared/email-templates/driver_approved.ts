// ============================================================
// TriciGo — Driver approved email template
//
// Sent when a driver profile becomes `approved`. Since 00724 it goes out
// when the approval's transaction commits, from the deferred trigger
// trg_send_driver_approved_email (send_driver_approved_email()), so it
// can say whether that approval paid the approval bonus (00691), which
// ops_set_driver_status pays after the status change.
//
// Before this template existed the trigger posted
// `template: 'driver_approved'` which fell through to the legacy
// "template-as-HTML-string" path, so the driver got an email whose
// body was the literal word "driver_approved". This template fixes it.
//
// data: { full_name, first_approval, bonus_cup, reason }
//   - first_approval: false when the profile had been approved before (a
//     re-approval after a suspension or a vehicle re-review, 00650).
//     Missing (the trigger before 00724) counts as a first approval.
//   - bonus_cup: the bonus this approval paid, from its ledger entry (the
//     amount is platform_config.driver_approval_bonus_cup when it was
//     paid). 0 or missing: no bonus line. Never a hard-coded amount.
//   - reason: unused for approvals.
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, escapeHtml } from './_layout.ts';

export interface DriverApprovedData {
  full_name: string;
  first_approval?: boolean;
  bonus_cup?: number;
  reason?: string;
}

export function driverApprovedSubject(data: DriverApprovedData): string {
  return isFirstApproval(data)
    ? '¡Tu cuenta TriciGo Conductor fue aprobada!'
    : 'Tu cuenta TriciGo Conductor está aprobada de nuevo';
}

export function driverApprovedHtml(data: DriverApprovedData): string {
  const name = typeof data.full_name === 'string' ? data.full_name.trim() : '';
  const bonus = bonusCup(data);
  const bonusLine = bonus
    ? `<p style="margin: 0 0 16px;">
      Para empezar, te acreditamos un bono de <strong>${escapeHtml(formatCup(bonus))}</strong>
      en tu crédito de comisión.
    </p>`
    : '';

  if (!isFirstApproval(data)) {
    const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${name ? `Hola, <strong>${escapeHtml(name)}</strong>.` : 'Hola.'}
    </p>
    <p style="margin: 0 0 16px;">
      Revisamos tu cuenta de conductor en TriciGo y está
      <strong style="color: ${COLORS.success};">aprobada</strong> de nuevo.
    </p>
    ${bonusLine}
    <p style="margin: 0;">
      Abre la app TriciGo Conductor y toca «Conectarme» para volver a recibir viajes.
    </p>
  `;
    return wrapHtml({
      preheader: 'Revisamos tu cuenta de conductor y está aprobada de nuevo.',
      hero: {
        title: 'Cuenta aprobada de nuevo',
        subtitle: 'Ya puedes volver a recibir viajes.',
      },
      body,
      footerNote: '¿Preguntas sobre tu cuenta? Escríbenos a soporte@tricigo.com.',
    });
  }

  const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${name ? `¡Felicitaciones, <strong>${escapeHtml(name)}</strong>!` : '¡Felicitaciones!'}
    </p>
    <p style="margin: 0 0 16px;">
      Terminamos de revisar tu solicitud y tu cuenta de conductor en TriciGo fue
      <strong style="color: ${COLORS.success};">aprobada</strong>. Ya puedes conectarte y
      empezar a recibir viajes.
    </p>
    ${bonusLine}
    <p style="margin: 0 0 8px; font-family: ${FONT_STACK}; font-size: 15px; font-weight: 600; color: ${COLORS.ink};">
      Próximos pasos:
    </p>
    <ol style="margin: 0 0 8px; padding-left: 20px; color: ${COLORS.text}; line-height: 1.6;">
      <li style="margin: 0 0 6px;">Abre la app TriciGo Conductor y toca «Conectarme».</li>
      <li style="margin: 0 0 6px;">Mientras estés en línea te llegan las ofertas de viajes cercanos. Acepta la que te sirva antes de que se acabe el tiempo.</li>
      <li style="margin: 0 0 6px;">La comisión de cada viaje se descuenta de tu crédito de comisión. Cuando esté bajo, recárgalo desde la billetera de la app para seguir aceptando viajes.</li>
    </ol>
  `;

  return wrapHtml({
    preheader: bonus
      ? `Tu cuenta de conductor fue aprobada y te acreditamos ${formatCup(bonus)} de bono.`
      : '¡Tu cuenta de conductor fue aprobada! Ya puedes conectarte.',
    hero: {
      title: '¡Cuenta aprobada!',
      subtitle: 'Ya puedes conectarte y recibir viajes.',
    },
    body,
    footerNote: '¿Dudas para arrancar? Escríbenos a soporte@tricigo.com.',
  });
}

function isFirstApproval(data: DriverApprovedData): boolean {
  return data.first_approval !== false;
}

/** A positive whole amount, or 0. The trigger sends a number; anything else is no bonus. */
function bonusCup(data: DriverApprovedData): number {
  const n = Number(data.bonus_cup);
  return Number.isFinite(n) && n >= 1 ? Math.round(n) : 0;
}

/** As the apps show CUP (formatCUP in @tricigo/utils): "1,000 CUP". */
function formatCup(n: number): string {
  return `${Math.round(n).toLocaleString('es-CU')} CUP`;
}
