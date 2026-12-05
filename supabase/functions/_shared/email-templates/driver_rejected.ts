// ============================================================
// TriciGo — Driver rejected email template
//
// Sent by trg_send_driver_status_email (DB trigger on
// `driver_profiles` AFTER UPDATE status) when status='rejected'.
//
// Before this template existed the trigger posted
// `template: 'driver_rejected'` which fell through to the legacy
// "template-as-HTML-string" path, so the applicant got an email
// whose body was the literal word "driver_rejected". This template
// fixes it.
//
// data: { full_name, reason }  (reason may be empty)
//
// send_driver_status_email() passes no reason for a rejection today: the one the panel asks for
// stays in admin_actions. Without a reason the e-mail sends the applicant to the documents and to
// support, the same as the push ("Revisa tus documentos"), instead of "corrigiendo lo indicado".
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, detailRow, greeting } from './_layout.ts';

export interface DriverRejectedData {
  full_name: string;
  reason?: string;
}

export const driverRejectedSubject = 'Tu solicitud TriciGo Conductor — actualización';

export function driverRejectedHtml(data: DriverRejectedData): string {
  const reason = data.reason?.trim();

  const reasonBlock = reason
    ? `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="margin: 0 0 8px;">${detailRow('Motivo', reason)}</table>`
    : '';

  const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${greeting(data.full_name)}
    </p>
    <p style="margin: 0 0 16px;">
      Revisamos tu solicitud para ser conductor en TriciGo y por ahora
      <strong>no pudimos aprobarla</strong>.
    </p>
    ${reasonBlock}
    <p style="margin: 16px 0 0; font-family: ${FONT_STACK}; font-size: 14px; color: ${COLORS.text}; line-height: 1.6;">
      ${
        reason
          ? 'Puedes volver a postularte corrigiendo lo indicado. Si crees que se trata de un error, contáctanos y lo revisamos.'
          : 'Revisa tus documentos en la app TriciGo Conductor. Si quieres saber qué corregir, o crees que se trata de un error, escríbenos a soporte@tricigo.com y lo revisamos.'
      }
    </p>
  `;

  return wrapHtml({
    preheader: 'Actualización sobre tu solicitud de conductor en TriciGo.',
    hero: {
      title: 'Actualización de tu solicitud',
      subtitle: reason ? 'Revisa el motivo y vuelve a postularte.' : 'Revisa tus documentos en la app.',
    },
    body,
    footerNote:
      '¿Preguntas sobre tu solicitud? Escríbenos a soporte@tricigo.com.',
  });
}
