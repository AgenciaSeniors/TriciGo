import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { COLORS, WEB_ORIGIN, wrapHtml } from './_layout.ts';

// The header must read the same in every mail client, Gmail's dark mode
// included. Gmail (Android and iOS apps) ignores prefers-color-scheme: it
// darkens light backgrounds and light-on-dark text on its own, but never
// touches images. A logo that relies on a dark/light swap, or on the card
// staying white, disappears there. So the logo is a single all-white image on
// the brand orange, a mid-lightness color Gmail leaves alone.

const LOGO_FILE = 'logo-email-on-orange.png';

function headerCell(html: string): string {
  const img = html.indexOf('<img');
  return html.slice(html.lastIndexOf('<td', img), img);
}

function cellAfterHeader(html: string): string {
  const headerEnd = html.indexOf('</tr>', html.indexOf('<img'));
  const next = html.indexOf('<td', headerEnd);
  return html.slice(next, html.indexOf('>', next) + 1);
}

describe('wrapHtml header', () => {
  const html = wrapHtml({ hero: { title: 'Contrato generado' }, body: '<p>Hola</p>' });

  it('shows one logo, the all-white one, with the brand name as alt text', () => {
    const imgs = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(imgs).toHaveLength(1);
    expect(imgs[0]).toContain(`src="${WEB_ORIGIN}/${LOGO_FILE}"`);
    expect(imgs[0]).toContain('alt="TriciGo"');
  });

  it('puts the logo on the brand orange, as attribute and as inline style', () => {
    const td = headerCell(html);
    expect(td).toContain(`bgcolor="${COLORS.primary}"`);
    expect(td).toContain(`background-color: ${COLORS.primary}`);
  });

  it('does not depend on prefers-color-scheme', () => {
    expect(html).not.toContain('prefers-color-scheme');
    expect(html).not.toContain('logo-email-light.png');
    expect(html).not.toContain('logo-email-dark.png');
  });

  it('joins the orange band and the hero into one block', () => {
    // No bottom padding under the logo: the orange hero continues right below it.
    expect(headerCell(html)).toMatch(/padding: 28px 32px 0;/);
    expect(cellAfterHeader(html)).toContain(`bgcolor="${COLORS.primary}"`);
  });

  it('closes the orange band with padding when there is no hero', () => {
    const quiet = wrapHtml({ body: '<p>Hola</p>' });
    const td = headerCell(quiet);
    expect(td).toContain(`bgcolor="${COLORS.primary}"`);
    expect(td).toMatch(/padding: 28px 32px 24px/);
  });

  it('ships the logo file that the header links to', () => {
    // Served from tricigo.com by the web app; a rename here breaks every email.
    const file = fileURLToPath(new URL(`../../../../apps/web/public/${LOGO_FILE}`, import.meta.url));
    expect(existsSync(file)).toBe(true);
  });
});
