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
// - Review of #1406, R1: the open phone menu was taller than a 320×568 screen,
//   and the header is sticky, so scrolling the page never brought «Blog» into
//   view. The header is now at most as tall as the screen and the menu scrolls
//   on its own.
// - Review of #1406, R2: with a session the links did not fit just above
//   768 px. The phone menu stays until the longest nav fits.
//
// jsdom has no layout: the CSS checks below read the real globals.css. The
// sizes were measured in Chrome with Montserrat (see the PR).
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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

const CSS = readFileSync(join(__dirname, '..', '..', 'app', 'globals.css'), 'utf8');

/** Adds the real globals.css to the page, for getComputedStyle. jsdom skips its @media blocks. */
function withGlobalCss(): () => void {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
  return () => style.remove();
}

/** The body of every `@media (max-width: Npx)` block, with its N. */
function maxWidthBlocks(css: string): { maxWidth: number; body: string }[] {
  const blocks: { maxWidth: number; body: string }[] = [];
  const re = /@media \(max-width: (\d+)px\)\s*\{/g;
  for (let m = re.exec(css); m; m = re.exec(css)) {
    let depth = 1;
    let j = m.index + m[0].length;
    while (depth > 0 && j < css.length) {
      if (css[j] === '{') depth += 1;
      if (css[j] === '}') depth -= 1;
      j += 1;
    }
    blocks.push({ maxWidth: Number(m[1]), body: css.slice(m.index + m[0].length, j - 1) });
  }
  return blocks;
}

/**
 * Measured in Chrome with Montserrat: in Portuguese, with «Recarregar» and the
 * «9+» bubble, the signed-in links and the theme button reach the bar's
 * padding below 850 px. A classic scrollbar (Windows) takes up to 17 px of the
 * page but not of the width the media query sees.
 */
const SIGNED_IN_NAV_NEEDS_PX = 850;
const CLASSIC_SCROLLBAR_PX = 17;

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

  it('the open phone menu fits the screen and scrolls on its own, under the sticky bar', async () => {
    const removeCss = withGlobalCss();
    try {
      await render();
      const menu = await openMenu();
      const header = menu.closest('header');
      if (!header) throw new Error('the menu is not inside the header');
      // Sticky: scrolling the page never moves the menu, so the menu has to scroll.
      expect(getComputedStyle(header).position).toBe('sticky');
      expect(getComputedStyle(header).flexDirection).toBe('column');
      expect(getComputedStyle(header).maxHeight).toMatch(/^100d?vh$/);
      expect(getComputedStyle(header.querySelector('.header-bar')!).flexShrink).toBe('0');
      expect(getComputedStyle(menu).overflowY).toBe('auto');
      // A flex item does not shrink below its content without this, and would not scroll.
      expect(getComputedStyle(menu).minHeight).toBe('0px');
    } finally {
      removeCss();
    }
  });

  it('keeps the computer links from 769 px: the wider breakpoint is only for a session', async () => {
    await render();
    expect(document.querySelector('header')!.classList).not.toContain('header-signed-in');
  });
});

describe('web header with a session', () => {
  async function render(unread = 0, who: { id: string; email?: string | null; phone?: string | null } = { id: 'u-header-1', email: 'ana@example.com' }) {
    backend.onPath('/rest/v1/notifications', () =>
      new Response(null, { status: 200, headers: { 'content-range': `*/${unread}` } }),
    );
    await backend.signIn(who);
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

  it('a session with only a phone shows it with its own country code (TG-102)', async () => {
    // GoTrue keeps auth.users.phone without "+": 29022123 is +290 22123, not a Cuban number.
    await render(0, { id: 'u-header-2', phone: '29022123', email: 'phone_29022123@tricigo.app' });
    const menu = await openMenu();
    expect(menu.textContent).toContain('+290 22123');
    expect(menu.textContent).not.toContain('+53');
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

  it('keeps the phone menu until the longer signed-in nav fits, scrollbar included', async () => {
    await render(12);
    expect(document.querySelector('header')!.classList).toContain('header-signed-in');
    const block = maxWidthBlocks(CSS).find(({ body }) =>
      /\.header-signed-in \.nav-desktop\s*\{[^}]*display:\s*none/.test(body)
      && /\.header-signed-in \.nav-mobile-toggle\s*\{[^}]*display:\s*flex/.test(body)
      && /\.header-signed-in \.nav-mobile-menu\s*\{[^}]*display:\s*flex/.test(body));
    expect(block, 'no @media block hands the signed-in header to the phone menu').toBeDefined();
    expect(block!.maxWidth).toBeGreaterThanOrEqual(SIGNED_IN_NAV_NEEDS_PX + CLASSIC_SCROLLBAR_PX);
  });
});
