// ============================================================
// TriciGo — Login link e-mail (TG-3)
//
// Sent by the Edge Function send-login-email-link: the link that opens the
// account without the SMS code. That function renders it and hands the HTML to
// send-email, so the template is not in the registry of index.ts and a change
// here needs only send-login-email-link to be deployed.
// data: { full_name, login_link }. login_link already went through qpSafeUrl.
// ============================================================

import { wrapHtml, greeting, COLORS, FONT_STACK } from './_layout.ts';

export interface LoginLinkData {
  full_name?: string | null;
  login_link: string;
}

export const loginLinkSubject = 'Tu enlace para entrar a TriciGo';

export function loginLinkHtml(data: LoginLinkData): string {
  // The first name is enough, and full_name is free text its owner writes.
  const firstName = (data.full_name ?? '').trim().split(/\s+/)[0] ?? '';

  const body = `
    <p style="margin: 0 0 16px; font-family: ${FONT_STACK}; font-size: 16px; color: ${COLORS.ink};">
      ${greeting(firstName)}
    </p>
    <p style="margin: 0 0 16px;">
      Toca el botón para entrar a tu cuenta sin esperar el código por SMS.
    </p>
    <p style="margin: 0 0 16px; font-size: 14px; color: ${COLORS.muted};">
      Vence en 1 hora y sirve una sola vez.
    </p>
    <p style="margin: 0;">
      Si no pediste entrar, ignora este correo: tu cuenta sigue segura. No se lo reenvíes
      a nadie, porque quien abra el enlace entra a tu cuenta.
    </p>
  `;

  return wrapHtml({
    preheader: 'Entra a tu cuenta sin esperar el código por SMS. Vence en 1 hora.',
    hero: { title: 'Entra a TriciGo' },
    body,
    cta: { label: 'Entrar a mi cuenta', href: data.login_link },
    footerNote: '¿No fuiste tú? Escríbenos a soporte@tricigo.com',
  });
}
