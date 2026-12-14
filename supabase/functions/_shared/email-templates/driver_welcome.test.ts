import { describe, expect, it } from 'vitest';
import { driverWelcomeHtml, driverWelcomeSubject } from './driver_welcome.ts';
import { isTemplateKey, renderTemplate } from './index.ts';

// The driver's own welcome (TG-3): sent by trg_send_driver_welcome_email (00724) when the driver
// sends the application. It welcomes them and says we are reviewing it.

/**
 * The e-mail as plain text: no tags, numeric entities decoded (wrapHtml writes accents as &#NNN;),
 * no space before punctuation ("<strong>Ana</strong>." reads "Ana.").
 */
function text(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .replace(/ ([.,!?:;])/g, '$1');
}

describe('driver_welcome', () => {
  it('is a registered template, so send-email renders it instead of rejecting the key', () => {
    expect(isTemplateKey('driver_welcome')).toBe(true);
    const rendered = renderTemplate('driver_welcome', { full_name: 'Ana' });
    expect(rendered.subject).toBe(driverWelcomeSubject);
    expect(text(rendered.html)).toContain('Recibimos tu solicitud');
  });

  it('welcomes the driver and says the application is being reviewed', () => {
    const body = text(driverWelcomeHtml({ full_name: 'Ana Pérez' }));
    expect(body).toContain('Hola, Ana Pérez.');
    expect(body).toContain('Gracias por registrarte para conducir con TriciGo');
    expect(body).toContain('Te damos la bienvenida a TriciGo Conductor');
    expect(body).toContain('nuestro equipo ya la está revisando: tus datos, tu vehículo y tus documentos');
    expect(body).toContain('te escribimos para contarte el resultado');
    expect(body).toContain('soporte@tricigo.com');
    expect(driverWelcomeSubject).toBe('Recibimos tu solicitud para conducir con TriciGo');
  });

  it('is not the rider welcome', () => {
    const html = driverWelcomeHtml({ full_name: 'Ana' });
    expect(text(html)).not.toContain('Pedir mi primer viaje');
    expect(html).not.toContain('/book');
  });

  it('greets without a name as "Hola." and never "Hola, ."', () => {
    for (const full_name of [undefined, '', '   ']) {
      const body = text(driverWelcomeHtml({ full_name }));
      expect(body).toContain('Hola.');
      expect(body).not.toMatch(/Hola,\s*\./);
    }
  });

  it('escapes the name', () => {
    const html = driverWelcomeHtml({ full_name: '<a href="https://evil.example">Ver</a>' });
    expect(html).not.toContain('<a href="https://evil.example"');
    expect(text(html)).toContain('<a href="https://evil.example">Ver</a>');
  });
});
