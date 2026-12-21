import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import DeliveryPolicyPage from '../app/delivery-policy/page';
import { SUPPORT_EMAIL } from '../lib/contact';

it('leaves room around the four policy links when the sticky header wraps', () => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(<DeliveryPolicyPage />);
  const links = [...page.querySelectorAll<HTMLAnchorElement>('main section a')];
  expect(links.map(link => link.getAttribute('href'))).toEqual([
    '/refunds',
    '/terms',
    `mailto:${SUPPORT_EMAIL}`,
    '/contact',
  ]);

  // jsdom cannot scroll. The browser check measures the resulting outline.
  for (const link of links) {
    expect(link.getAttribute('style')).toContain('scroll-margin-block:min(6rem, 35vh) 6px');
  }
});

it('lets the email break at the domain without changing the copied address', () => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(<DeliveryPolicyPage />);
  const email = page.querySelector('main section a[href^="mailto:"]')!;
  expect(email.textContent).toBe(SUPPORT_EMAIL);
  expect(email.querySelector('wbr')?.previousSibling?.textContent).toBe(SUPPORT_EMAIL.split('@')[0] + '@');
});
