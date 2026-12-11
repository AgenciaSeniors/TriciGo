import { describe, expect, it } from 'vitest';
import { driverRejectedHtml } from './driver_rejected.ts';

// send_driver_status_email() passes no reason for a rejection (the reason the panel asks for is
// kept in admin_actions and never reaches the e-mail). Without one, the e-mail must not tell the
// applicant to fix "lo indicado": nothing is indicated.

/** The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;). */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ');
}

describe('driver_rejected', () => {
  it('without a reason, sends the applicant to the documents and to support', () => {
    for (const reason of [undefined, '', '   ']) {
      const body = text(driverRejectedHtml({ full_name: 'Ana', reason }));
      expect(body).not.toContain('lo indicado');
      expect(body).not.toContain('Motivo');
      expect(body).toContain('Revisa tus documentos en la app TriciGo Conductor');
      expect(body).toContain('soporte@tricigo.com');
    }
  });

  it('with a reason, shows it and asks to correct it', () => {
    const body = text(driverRejectedHtml({ full_name: 'Ana', reason: 'La licencia está vencida' }));
    expect(body).toContain('Motivo');
    expect(body).toContain('La licencia está vencida');
    expect(body).toContain('corrigiendo lo indicado');
  });
});
