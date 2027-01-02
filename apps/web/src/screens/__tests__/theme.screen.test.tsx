// ============================================================
// One theme for the header and /profile/settings (TG-125).
//
// Each kept its own copy: picking "Oscuro" in the settings left the header with
// the black logo on black, and the button of the header did not move the
// settings. The styles are the real globals.css, so what shows is what a person
// sees.
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, queryAllButtons, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/profile/settings',
}));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('next/image', () => ({ default: (props: ComponentProps<'img'>) => <img {...props} /> }));

import { WebHeader } from '@/app/web-header';
import SettingsPage from '@/app/profile/settings/page';
import EditProfilePage from '@/app/profile/edit/page';
import { setThemePreference } from '@/lib/webTheme';

vi.setConfig({ testTimeout: 20_000 });

const RIDER = { id: '5f0c7a51-8d2e-4c43-9a1e-6b2f3c4d5e01', phone: '+5355550197' };
const html = document.documentElement;
let style: HTMLStyleElement;

beforeEach(async () => {
  localStorage.clear();
  html.setAttribute('data-theme', 'light');
  style = document.createElement('style');
  style.textContent = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');
  document.head.append(style);
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/users', (req) =>
    restRowsResponse(req, [{ id: RIDER.id, full_name: 'Ana Pérez', phone: RIDER.phone }]),
  );
  await backend.signIn(RIDER);
});

afterEach(() => {
  style.remove();
  setThemePreference('system');
});

const HeaderAndSettings = () => <><WebHeader /><SettingsPage /></>;

const visibleLogos = () =>
  [...document.querySelectorAll<HTMLImageElement>('header img[alt="TriciGo"]')]
    .filter((img) => getComputedStyle(img).display !== 'none')
    .map((img) => img.getAttribute('src'));

const chosen = () =>
  ['Claro', 'Oscuro', 'Sistema'].filter((name) => getButton(name).getAttribute('aria-pressed') === 'true');

describe('the theme', () => {
  it('is one for the header and the settings', async () => {
    await renderScreen(HeaderAndSettings);
    await waitFor(() => expect(chosen()).toEqual(['Sistema']));
    expect(visibleLogos()).toEqual(['/logo-wordmark.png']);

    await press(getButton('Oscuro'));
    expect(html.getAttribute('data-theme')).toBe('dark');
    expect(visibleLogos()).toEqual(['/logo-wordmark-white.png']);

    // The button of the header starts from what the settings left.
    await press(queryAllButtons('Cambiar tema')[0]!);
    expect(html.getAttribute('data-theme')).toBe('light');
    expect(localStorage.getItem('tricigo-theme')).toBe('light');
    expect(chosen()).toEqual(['Claro']);
    expect(visibleLogos()).toEqual(['/logo-wordmark.png']);

    await press(getButton('Sistema'));
    expect(localStorage.getItem('tricigo-theme')).toBeNull();
    // Never without the attribute: the dark rules need it.
    expect(html.getAttribute('data-theme')).toBe('light');
  });

  it('the fields of /profile/edit use the colors of the theme', async () => {
    await renderScreen(EditProfilePage);
    await waitFor(() => expect(document.getElementById('pe-name')).not.toBeNull());
    for (const id of ['pe-name', 'pe-email', 'pe-phone']) {
      expect(document.getElementById(id)!.classList.contains('input-base'), id).toBe(true);
    }
  });
});
