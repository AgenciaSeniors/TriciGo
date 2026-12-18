import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ContactPage from '../app/contact/page';
import EmpresasPage from '../app/empresas/page';
import { CONTACT_PHONE, SUPPORT_EMAIL } from '../lib/contact';

const css = readFileSync(join(__dirname, '../app/globals.css'), 'utf8');

describe.each([
  {
    name: 'contact',
    Page: ContactPage,
    size: '1.25rem',
    gap: '2rem',
    count: CONTACT_PHONE ? 3 : 2,
    links: [`mailto:${SUPPORT_EMAIL}`, ...(CONTACT_PHONE ? [`tel:${CONTACT_PHONE}`] : [])],
  },
  {
    name: 'business',
    Page: EmpresasPage,
    size: '1.35rem',
    gap: '2.5rem',
    count: 4,
    links: ['/empresas/registro', '/contact'],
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
