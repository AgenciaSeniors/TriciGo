// ============================================================
// TriciGo — Driver welcome email template (TG-3)
//
// The driver's own welcome, sent when they send their application: the
// first time their profile goes to `under_review`. Drivers do not get the
// rider welcome ("Pedir mi primer viaje", behavioral-emails, #1345).
//
// Sent by trg_send_driver_welcome_email (00724) once per account: the
// claim is a row in email_sends (template 'driver_welcome'). A driver who
// was approved before and goes back to review (a vehicle change, 00650)
// gets nothing; the panel decides and the approval e-mail follows.
//
// data: { full_name }  (may be empty)
// ============================================================

import { wrapHtml, COLORS, FONT_STACK, escapeHtml } from './_layout.ts';

export interface DriverWelcomeData {
  full_name?: string;
}

export const driverWelcomeSubject = 'Recibimos tu solicitud para conducir con TriciGo';

export function driverWelcomeHtml(data: DriverWelcomeData): string {
  const name = typeof data.full_name === 'string' ? data.full_name.trim() : '';
  const greeting = name ? `Hola, <strong>${escapeHtml(name)}</strong>.` : 'Hola.';

  const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${greeting}
    </p>
    <p style="margin: 0 0 16px;">
      Gracias por registrarte para conducir con TriciGo. Recibimos tu solicitud y
      nuestro equipo ya la está revisando: tus datos, tu vehículo y tus documentos.
      La revisión suele tardar menos de un día.
    </p>
    <p style="margin: 0 0 8px; font-family: ${FONT_STACK}; font-size: 15px; font-weight: 600; color: ${COLORS.ink};">
      Mientras tanto:
    </p>
    <ul style="margin: 0 0 16px; padding-left: 20px; color: ${COLORS.text}; line-height: 1.6;">
      <li style="margin: 0 0 6px;">Puedes ver el estado de tu solicitud en la app TriciGo Conductor.</li>
      <li style="margin: 0 0 6px;">Si no podemos aprobar algún documento, te avisamos para que subas uno nuevo.</li>
    </ul>
    <p style="margin: 0;">
      Cuando terminemos la revisión, te escribimos para contarte el resultado.
    </p>
  `;

  return wrapHtml({
    preheader: 'Te damos la bienvenida. Ya estamos revisando tu solicitud de conductor.',
    hero: {
      title: 'Recibimos tu solicitud',
      subtitle: 'Te damos la bienvenida a TriciGo Conductor.',
    },
    body,
    footerNote: '¿Preguntas sobre tu solicitud? Escríbenos a soporte@tricigo.com.',
  });
}
