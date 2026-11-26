// ============================================================
// The e-mail that carries a 6-digit code (00706): confirming one's own address
// in the driver app, or proving the old account during a recovery.
//
// Raw HTML through send-email's legacy path, like send-login-email-link: no
// template to register and no send-email redeploy. The only variable part is
// the code, and it must be six digits, so nothing a user typed reaches the mail.
// ============================================================
export type CodePurpose = 'confirm_email' | 'recover_account';

export function codeMailSubject(purpose: CodePurpose): string {
  return purpose === 'confirm_email'
    ? 'Tu código para confirmar tu correo en TriciGo'
    : 'Tu código para recuperar tu cuenta de TriciGo';
}

export function codeMailHtml({ code, purpose }: { code: string; purpose: CodePurpose }): string {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('code must be six digits');
  const what = purpose === 'confirm_email' ? 'confirmar tu correo' : 'recuperar tu cuenta';
  return '<!DOCTYPE html><html lang="es"><body style="font-family:system-ui,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#111">'
    + '<h2 style="color:#ff6a00;border-bottom:2px solid #ff6a00;padding-bottom:8px">TriciGo</h2>'
    + `<p>Escribe este código en la app para ${what}:</p>`
    + `<p style="font-size:32px;font-weight:700;letter-spacing:8px;margin:24px 0">${code}</p>`
    + '<p style="color:#555;font-size:14px">Vence en 10 minutos y sirve una sola vez. '
    + 'Si no lo pediste, ignora este correo: nadie puede usarlo sin entrar a la app.</p>'
    + '<p style="color:#777;font-size:12px">TriciGo — movilidad urbana en Cuba. No responder.</p>'
    + '</body></html>';
}
