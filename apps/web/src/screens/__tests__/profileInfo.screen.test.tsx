import { act, type ComponentProps } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { cleanupScreens, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import AboutPage from '@/app/profile/about/page';
import HelpPage from '@/app/profile/help/page';

const session = vi.hoisted(() => ({ getSession: vi.fn(), replace: vi.fn() }));
vi.mock('@tricigo/api', () => ({ getSupabaseClient: () => ({ auth: session }) }));
vi.mock('next/navigation', () => ({ useRouter: () => session }));
vi.mock('next/link', () => ({ default: (props: ComponentProps<'a'>) => <a {...props} /> }));
vi.mock('next/image', () => ({ default: (props: ComponentProps<'img'>) => <img {...props} /> }));

afterEach(async () => {
  await cleanupScreens();
  vi.resetAllMocks();
  await i18n.changeLanguage('es');
});

for (const [name, Page, loading] of [
  ['about', AboutPage, 'profile.loading'],
  ['help', HelpPage, 'help.loading'],
] as const) {
  it.each(['es', 'en', 'pt'])(name + ' announces a single pending state in %s', async (language) => {
    await i18n.changeLanguage(language);
    session.getSession.mockReturnValue(new Promise(() => {}));
    await renderScreen(Page);
    const statuses = document.querySelectorAll('[role="status"]');
    expect(statuses).toHaveLength(1);
    expect(statuses[0]?.textContent).toBe(i18n.t('web:' + loading));
    expect(document.querySelector('main, a, button')).toBeNull();
  });

  it(name + ' keeps its signed-out destination', async () => {
    session.getSession.mockResolvedValue({ data: { session: null } });
    await renderScreen(Page);
    expect(document.querySelector('main, [role="status"]')).toBeNull();
    if (name === 'about') expect(session.replace).toHaveBeenCalledWith(expect.stringMatching(/^\/login/));
    else expect(document.querySelector('a')?.getAttribute('href')).toBe('/login');
  });

  it.each(['es', 'en', 'pt'])(name + ' keeps named navigation and peer sections in %s', async (language) => {
    await i18n.changeLanguage(language);
    session.getSession.mockResolvedValue({ data: { session: { user: { id: 'qa-reader' } } } });
    await renderScreen(Page);
    await waitFor(() => expect(document.querySelector('main h1')).not.toBeNull());
    expect(document.querySelector('[role="status"]')).toBeNull();
    expect(session.getSession).toHaveBeenCalledTimes(1);
    expect(document.querySelector('main a[href="/profile"]')?.getAttribute('aria-label')).toBe(i18n.t('common:back'));
    expect(document.querySelectorAll('main h2')).toHaveLength(2);
    expect(document.querySelector('main h3')).toBeNull();
    const email = document.querySelector('main a[href="mailto:soporte@tricigo.com"]');
    expect(email?.textContent).toBe('soporte@tricigo.com');
    expect(email?.querySelector('wbr')).not.toBeNull();
    if (name === 'about') {
      expect(document.querySelectorAll('h2 img[alt="TriciGo"]')).toHaveLength(2);
      expect(document.querySelector('a[href="/blog"]')?.textContent).toBe(i18n.t('web:profile.menu_blog'));
      expect(document.querySelector('a[href="/terms"]')).not.toBeNull();
      expect(document.querySelector('a[href="/privacy"]')).not.toBeNull();
    } else {
      expect(document.querySelector('button[aria-expanded="false"]')?.getAttribute('type')).toBe('button');
    }
  });
}

it('keeps keyboard focus across translations and the same answer target after filtering', async () => {
  session.getSession.mockResolvedValue({ data: { session: { user: { id: 'qa-reader' } } } });
  await renderScreen(HelpPage);
  await waitFor(() => expect(document.querySelector('main h1')).not.toBeNull());
  const payment = document.querySelectorAll<HTMLButtonElement>('button[aria-controls]')[1]!;
  const target = payment.getAttribute('aria-controls')!;
  payment.focus();
  await act(async () => { await i18n.changeLanguage('en'); });
  expect(document.activeElement).toBe(payment);
  expect(payment.textContent).toContain(i18n.t('web:help.q2_question'));
  await act(async () => { await i18n.changeLanguage('es'); });
  await typeInto(document.querySelector<HTMLInputElement>('input[type="search"]')!, 'pago');
  expect(payment.isConnected).toBe(true);
  expect(payment.getAttribute('aria-controls')).toBe(target);
  await press(payment);
  expect(document.getElementById(target)?.hidden).toBe(false);
});
