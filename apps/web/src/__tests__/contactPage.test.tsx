import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ContactPage from '../app/contact/page';
import { SUPPORT_WHATSAPP_PHONES, supportWhatsAppUrl } from '@tricigo/utils';
import { SUPPORT_EMAIL } from '../lib/contact';
import { corporateServiceJsonLd, siteJsonLd } from '../lib/siteJsonLd';

function serverPage() {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<ContactPage />);
  return container.querySelector('main')!;
}

describe('public contact details before hydration', () => {
  it('keeps the visible addresses and their destinations in sync', () => {
    const links = Array.from(serverPage().querySelectorAll('a'));
    expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
      [SUPPORT_EMAIL, `mailto:${SUPPORT_EMAIL}`],
      // The number of the panel, or this one until it answers: the same WhatsApp as /support.
      ['chatear con soporte por WhatsApp', supportWhatsAppUrl(SUPPORT_WHATSAPP_PHONES[0])],
    ]);
  });

  // The Brazilian line went out and there is no Cuban one yet (Eduardo, 2026-12-23).
  it('offers no phone line, and neither does what the site tells the search engines', () => {
    const main = serverPage();
    expect(main.querySelector('a[href^="tel:"]')).toBeNull();
    expect(main.textContent).not.toMatch(/tel[eé]fono|\+\d/i);
    expect(JSON.stringify([siteJsonLd, corporateServiceJsonLd])).not.toMatch(/telephone|\+\d{2}/);
  });

  it('leaves room for the wrapped header and the focus outline on both contact links', () => {
    for (const link of serverPage().querySelectorAll('a')) {
      expect(link.style.scrollMarginBlockStart).toBe('min(6rem, 35vh)');
      expect(link.style.scrollMarginBlockEnd).toBe('4px');
    }
  });

  it('offers a line break before the domain instead of stranding the last letter', () => {
    const email = serverPage().querySelector('a[href^="mailto:"]')!;
    const split = email.querySelector('wbr');
    expect(split?.previousSibling?.textContent).toMatch(/@$/);
    expect(split?.nextSibling?.textContent).toBe(SUPPORT_EMAIL.split('@')[1]);
  });

  it('distinguishes both inline contact links from prose without relying on colour', () => {
    for (const link of serverPage().querySelectorAll('a')) {
      expect(link.style.textDecoration).toContain('underline');
    }
  });

  it('lets long contact and registration details wrap at enlarged text sizes', () => {
    const main = serverPage();
    expect(main.style.overflowWrap).toBe('anywhere');
    expect(main.style.overflow).not.toBe('hidden');
  });
});
