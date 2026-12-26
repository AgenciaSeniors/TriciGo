// ============================================================
// Profile → Acerca de (TG-17): who runs TriciGo, its documents and how to write.
// Without a session or a connection it opens the same: nothing in it is read
// from the account.
// ============================================================

import type { ReactNode } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n/web';
import { renderScreen, screenText } from '@tricigo/screen-test/dom';
import { installFakeSupabase } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import AboutPage from '@/app/profile/about/page';

afterEach(async () => { await i18n.changeLanguage('es'); });

it.each(['es', 'en', 'pt'] as const)('names the company, its documents and its address in %s', async (language) => {
  await i18n.changeLanguage(language);
  const backend = installFakeSupabase();
  const { container } = await renderScreen(AboutPage);
  expect(container.querySelectorAll('h1')).toHaveLength(1);
  expect(container.querySelector('h1')!.textContent).toBe(i18n.t('web:profile.menu_about'));
  expect([...container.querySelectorAll('main a')].map((a) => a.getAttribute('href'))).toEqual([
    '/profile', '/privacy', '/terms', '/blog', 'mailto:soporte@tricigo.com', '/contact',
  ]);
  for (const text of ['MACH DIGITAL TECH S.R.L.', 'CUI 54552055', 'J2026027319006', 'Str. Lungă nr. 149', 'soporte@tricigo.com', String(i18n.t('web:profile.about_description'))]) {
    expect(screenText()).toContain(text);
  }
  expect(backend.requests).toEqual([]);
});
