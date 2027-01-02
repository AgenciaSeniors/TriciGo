import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ContactPage from '../app/contact/page';
import EmpresasPage from '../app/empresas/page';
import styles from '../components/ui/ui.module.css';
import { SUPPORT_WHATSAPP_PHONES, supportWhatsAppUrl } from '@tricigo/utils';
import { SUPPORT_EMAIL } from '../lib/contact';

const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');

describe.each([
  {
    name: 'contact',
    Page: ContactPage,
    size: '1.25rem',
    gap: '2rem',
    count: 3,
    links: [`mailto:${SUPPORT_EMAIL}`, supportWhatsAppUrl(SUPPORT_WHATSAPP_PHONES[0])],
  },
  {
    name: 'business',
    Page: EmpresasPage,
    size: '1.35rem',
    gap: '2.5rem',
    count: 4,
    links: ['/empresas/registro', '/refunds', '/contact'],
  },
])('$name sections', ({ Page, size, gap, count, links }) => {
  const styles = document.createElement('style');
  beforeEach(() => {
    styles.textContent = css;
    document.head.append(styles);
    document.body.innerHTML = renderToStaticMarkup(<Page />);
  });
  afterEach(() => {
    document.body.replaceChildren();
    styles.remove();
  });

  it('keeps the heading scale, section spacing and reading order', () => {
    const sections = document.querySelectorAll('main > section');
    expect(sections).toHaveLength(count);
    if (Page === ContactPage) {
      expect(document.querySelectorAll('main > section > h2 svg[aria-hidden="true"]')).toHaveLength(3);
    } else {
      expect(document.querySelector('[data-story="equipo"] img')?.getAttribute('src')).toContain('/escenas/turno.webp');
      expect(document.querySelectorAll('[data-guide="business"] button')).toHaveLength(3);
    }
    for (const section of sections) {
      const heading = section.querySelector('h2:first-child')!;
      expect(heading.textContent?.trim()).toBeTruthy();
      expect(getComputedStyle(heading).fontSize).toBe(size);
      expect(getComputedStyle(section).marginBottom).toBe(gap);
      expect(heading.nextElementSibling?.textContent?.trim()).toBeTruthy();
    }
  });

  it('distinguishes inline links from prose without relying on color', () => {
    const anchors = [...document.querySelectorAll('main section a')];
    expect(anchors.map((a) => a.getAttribute('href'))).toEqual(links);
    for (const a of anchors) {
      expect(getComputedStyle(a).textDecoration).toContain('underline');
    }
  });
});

// Layout rules for /empresas. Chromium measurements are in docs/qa/tg17/empresas.
describe('business page with enlarged text', () => {
  function page() {
    const root = document.createElement('div');
    root.innerHTML = renderToStaticMarkup(<EmpresasPage />);
    return root.querySelector('main')!;
  }

  it('says the invoice is downloaded: nobody sends it at the end of the month', () => {
    const text = page().textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('descargas la factura de cada mes');
    expect(text).not.toMatch(/recib\w+ la factura/);
  });

  // /refunds: TriciCoin is not refunded, with two exceptions. This page used to say "en cualquier momento".
  it('promises no refund of the balance and links the policy', () => {
    const answer = Array.from(page().querySelectorAll('h3')).find(h => h.textContent === '¿Qué pasa con el saldo no consumido?')!.nextElementSibling!;
    const text = answer.textContent!.replace(/\s+/g, ' ');
    expect(text).toContain('TriciCoin no se reembolsa');
    expect(text).not.toMatch(/cualquier momento|puedes pedir|devoluci/);
    expect(answer.querySelector('a')?.getAttribute('href')).toBe('/refunds');
  });

  it('keeps all six business benefits readable without announcing decorative icons', () => {
    const features = page().querySelector('section')!;
    const headings = Array.from(features.querySelectorAll('h3'));
    expect(headings.map(heading => heading.textContent)).toEqual([
      'Recarga vía NETOPIA',
      'Control de presupuesto',
      'Flota exclusiva (opcional)',
      'Gestión del equipo',
      'Facturas mensuales PDF',
      'Viajes por empleado',
    ]);
    for (const heading of headings) {
      const card = heading.parentElement!;
      const description = card.querySelector('p')!;
      expect(description.textContent?.trim()).toBeTruthy();
      expect(card.textContent).toBe(`${heading.textContent}${description.textContent}`);
      const icon = card.querySelector('svg')!;
      expect(icon.getAttribute('aria-hidden')).toBe('true');
      expect(icon.hasAttribute('tabindex')).toBe(false);
      expect(heading.closest('[aria-hidden="true"]')).toBeNull();
    }
  });

  it('lets long words wrap and keeps the feature columns within the page', () => {
    const main = page();
    expect(main.style.overflowWrap).toBe('anywhere');
    expect(main.querySelector('h1')!.getAttribute('style')).toContain('font-size:clamp(');
    const cards = main.querySelectorAll('section:first-of-type h3');
    expect(cards).toHaveLength(6);
    const grid = cards[0]!.parentElement!.parentElement!;
    expect(grid.className).toBe(styles.features);
  });

  it('leaves space for both registration labels when text grows', () => {
    const links = page().querySelectorAll('a[href="/empresas/registro"]');
    expect(links).toHaveLength(3);
    for (const link of [links[0]!, links[2]!]) {
      // The shared button (ui/Button): its gutters shrink with the screen.
      expect(link.getAttribute('style')).toContain('padding-inline:min(6vw, var(--space-lg))');
    }
    expect(links[2]!.parentElement!.getAttribute('style')).toContain('padding-inline:min(2rem, 5vw)');
  });
});
