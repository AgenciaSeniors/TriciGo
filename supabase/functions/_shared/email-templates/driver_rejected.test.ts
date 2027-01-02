import { describe, expect, it } from 'vitest';
import { driverRejectedHtml } from './driver_rejected.ts';

// send_driver_status_email() passes the reason the panel asked for (00822). A rejection written any
// other way has none: then the e-mail must not tell the applicant to fix "lo indicado".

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

  // The panel's field is free text: it can be a paragraph, with line breaks, or carry markup.
  it('shows a long reason as a paragraph of its own, with its line breaks and nothing of it as markup', () => {
    const html = driverRejectedHtml({
      full_name: 'Ana',
      reason: 'Solo la foto del vehículo es válida.\r\nFalta: <a href="https://evil.example">la licencia</a>',
    });
    expect(html).not.toContain('<a href="https://evil.example"');
    expect(html).toMatch(/v&#225;lida\.\s*<br>\s*Falta: &lt;a href/);
    const cell = html.slice(0, html.indexOf('Solo la foto')).match(/<(?:td|div|p)[^>]*>\s*(?:<strong[\s\S]*<\/strong>\s*)?$/)?.[0] ?? '';
    expect(cell).not.toContain('align="right"');
    expect(cell).toMatch(/^<div/);
  });
});
