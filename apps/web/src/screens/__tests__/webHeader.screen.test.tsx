// ============================================================
// The web's header, on every page (TG-135, header part).
//
// - F08: the phone menu without a session had three links 18 px tall and no
//   «Pedir viaje», Empresas or the services. Every row is now 48 px.
// - F09: with a session there was no way to request a ride: «Pedir viaje» is
//   the first link.
// - F10: with a session, «Recargar» opened /recargar, the form for topping up a
//   relative. It goes to the person's own wallet, /wallet.
// - F11: «Conductores» went to /#conductores instead of /conductores.
// - F12: on a computer the avatar was not a link and «Salir» signed out in one
//   tap. The avatar opens the profile, where «Cerrar sesión» already is.
// - V38: the «9+» bubble sat on top of «Notificaciones». It now follows the
//   text instead of being placed over it.
// ============================================================

import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { notificationService } from '@tricigo/api';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

import { WebHeader } from '@/app/web-header';

const SERVICES: [string, string][] = [
  ['Triciclo', '/triciclo'],
  ['Moto', '/moto'],
  ['Auto', '/auto'],
  ['Mensajería', '/mensajeria'],
];

let backend: FakeSupabase;

beforeEach(() => {
  // No saved theme makes the header ask matchMedia, which jsdom lacks.
  localStorage.setItem('tricigo-theme', 'light');
  backend = installFakeSupabase();
  // «Recargar» only shows while the diaspora top-up flag is on.
  backend.onPath('/rest/v1/feature_flags', (req) => restRowsResponse(req, [{ value: true }]));
  backend.onPath('/rest/v1/notifications', (req) => emptyRestResponse(req));
  // The live inbox would open a websocket; the count request is enough here.
  vi.spyOn(notificationService, 'subscribeToNotifications').mockReturnValue({
    unsubscribe: vi.fn(),
  } as unknown as ReturnType<typeof notificationService.subscribeToNotifications>);
});

/** [text, href] of every link inside `root`, in order. */
function links(root: Element): [string, string][] {
  return Array.from(root.querySelectorAll('a')).map((a) => [
    (a.textContent ?? '').replace(/\s+/g, ' ').trim(),
    a.getAttribute('href') ?? '',
  ]);
}

function desktopNav(): Element {
  const nav = document.querySelector('nav.nav-desktop');
  if (!nav) throw new Error('no desktop nav');
  return nav;
}

/** Opens the phone menu and returns it. */
async function openMenu(): Promise<Element> {
  await press(getButton(tr('nav.open_menu', { ns: 'web' })));
  const menu = document.querySelector('.nav-mobile-menu');
  if (!menu) throw new Error('the menu did not open');
  return menu;
}

describe('web header without a session', () => {
  async function render() {
    await renderScreen(WebHeader);
    // The login link shows once the session check is over.
    await waitFor(() => {
      if (!document.querySelector('a[href="/login"]')) throw new Error('session check still running');
    });
    await waitFor(() => {
      if (!document.querySelector('a[href="/recargar"]')) throw new Error('flag not loaded');
    });
  }

  it('sends «Conductores» to /conductores, not to a section of the home page', async () => {
    await render();
    expect(links(desktopNav())).toContainEqual([tr('nav.drivers', { ns: 'web' }), '/conductores']);
    const menu = await openMenu();
    expect(links(menu)).toContainEqual([tr('nav.drivers', { ns: 'web' }), '/conductores']);
    expect(document.querySelector('a[href="/#conductores"]')).toBeNull();
  });

  it('the phone menu offers «Pedir viaje» first, the services and Empresas', async () => {
    await render();
    const menu = await openMenu();
    const menuLinks = links(menu);
    expect(menuLinks[0]).toEqual(['Pedir viaje', '/book']);
    for (const service of SERVICES) expect(menuLinks).toContainEqual(service);
    expect(menuLinks).toContainEqual(['Empresas', '/empresas']);
    expect(menuLinks).toContainEqual([tr('nav.blog', { ns: 'web' }), '/blog']);
    expect(menuLinks).toContainEqual([tr('recharge.nav', { ns: 'web' }), '/recargar']);
  });

  it('every row of the phone menu is at least 48 px tall', async () => {
    await render();
    const menu = await openMenu();
    const anchors = Array.from(menu.querySelectorAll('a'));
    expect(anchors.length).toBeGreaterThanOrEqual(9);
    for (const a of anchors) expect(a.style.minHeight, a.textContent ?? '').toBe('48px');
  });
});

describe('web header with a session', () => {
  async function render(unread = 0) {
    backend.onPath('/rest/v1/notifications', () =>
      new Response(null, { status: 200, headers: { 'content-range': `*/${unread}` } }),
    );
    await backend.signIn({ id: 'u-header-1', email: 'ana@example.com' });
    await renderScreen(WebHeader);
    await waitFor(() => {
      if (!document.querySelector('nav.nav-desktop a[href="/rides"]')) throw new Error('session not loaded');
    });
    await waitFor(() => {
      if (!document.querySelector('nav.nav-desktop a[href="/notifications"]')) throw new Error('no inbox link');
      if (!links(desktopNav()).some(([text]) => text === tr('recharge.nav', { ns: 'web' }))) {
        throw new Error('flag not loaded');
      }
    });
  }

  it('«Pedir viaje» is the first link, on a computer and in the phone menu', async () => {
    await render();
    expect(links(desktopNav())[0]).toEqual(['Pedir viaje', '/book']);
    const menu = await openMenu();
    expect(links(menu)[0]).toEqual(['Pedir viaje', '/book']);
  });

  it('«Recargar» opens the wallet, not the form for topping up a relative', async () => {
    await render();
    const recharge = tr('recharge.nav', { ns: 'web' });
    expect(links(desktopNav())).toContainEqual([recharge, '/wallet']);
    const menu = await openMenu();
    expect(links(menu)).toContainEqual([recharge, '/wallet']);
    expect(document.querySelector('a[href="/recargar"]')).toBeNull();
  });

  it('on a computer the avatar opens the profile and «Salir» is not one tap away', async () => {
    await render();
    const nav = desktopNav();
    // The avatar shows the first letter of the e-mail.
    expect(links(nav)).toContainEqual(['A', '/profile']);
    const logout = tr('nav.logout', { ns: 'web' });
    const controls = Array.from(nav.querySelectorAll('a, button'));
    expect(controls.filter((el) => el.textContent?.trim() === logout || el.getAttribute('aria-label') === logout)).toEqual([]);
  });

  it('the «9+» bubble follows «Notificaciones» instead of covering it', async () => {
    await render(12);
    const inbox = await waitFor(() => {
      const a = desktopNav().querySelector<HTMLAnchorElement>('a[href="/notifications"]');
      if (!a?.textContent?.includes('9+')) throw new Error('no bubble yet');
      return a;
    });
    const bubble = Array.from(inbox.querySelectorAll<HTMLElement>('span')).find((s) => s.textContent === '9+');
    expect(bubble).toBeDefined();
    expect(bubble!.style.position).not.toBe('absolute');
  });
});
