import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import ContactPage from '../app/contact/page';
import { CONTACT_PHONE, CONTACT_PHONE_TEXT, SUPPORT_EMAIL } from '../lib/contact';

function serverPage() {
  const container = document.createElement('div');
  container.innerHTML = renderToStaticMarkup(<ContactPage />);
  return container.querySelector('main')!;
}

describe('public contact details before hydration', () => {
  it('keeps the visible addresses and their destinations in sync', () => {
    const links = Array.from(serverPage().querySelectorAll('a'));
    const expected = [[SUPPORT_EMAIL, `mailto:${SUPPORT_EMAIL}`]];
    if (CONTACT_PHONE) expected.push([CONTACT_PHONE_TEXT, `tel:${CONTACT_PHONE}`]);
    expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual(expected);
  });

  it('shows in groups the same number the link dials', () => {
    expect(CONTACT_PHONE_TEXT).toMatch(/^\+\d+( \d+)+$/);
    expect(CONTACT_PHONE_TEXT.replaceAll(' ', '')).toBe(CONTACT_PHONE);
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
