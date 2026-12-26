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
// sizes were measured in Chrome (see the PR).
// ============================================================

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, type ReactNode } from 'react';
import { getSupabaseClient, notificationService } from '@tricigo/api';
import { getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import {
  emptyRestResponse,
  installFakeSupabase,
  restRowsResponse,
  type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

// A pathname the test can change on the mounted header, like a Next link,
// Back or Forward does without reloading the page (TG-309).
const route = vi.hoisted(() => {
  let path = '/';
  const listeners = new Set<() => void>();
  return {
    get: () => path,
    set(next: string) {
      path = next;
      for (const l of listeners) l();
    },
    subscribe(l: () => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
  };
});

vi.mock('next/navigation', async () => {
  const { useSyncExternalStore } = await import('react');
  return { usePathname: () => useSyncExternalStore(route.subscribe, route.get, route.get) };
});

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
  route.set('/');
  window.history.replaceState(null, '', '/');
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
 * Measured in Chrome with the previous font: in Portuguese, with «Recarregar»
 * and the «9+» bubble, the signed-in links and the theme button reach the bar's
 * padding below 850 px. In Inter they take 21 px less, so the limit holds. A classic scrollbar (Windows) takes up to 17 px of the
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

  // TG-17 (#2004): the label of the link hid its count, and a new count drew the
  // links anew, so whoever was on one with the keyboard lost their place.
  const bell = () => desktopNav().querySelector<HTMLAnchorElement>('a[href="/notifications"]')!;

  it.each([[0, ''], [1, ' 1'], [9, ' 9'], [10, ' 9+'], [250, ' 9+']])('with %i unread the name of the link on a computer ends in «%s»', async (unread, end) => {
    await render(unread);
    const name = `${tr('nav.notifications', { ns: 'web' })}${end}`;
    await waitFor(() => expect(bell().getAttribute('aria-label')).toBe(name));
    // What is seen is what is said.
    expect(bell().textContent).toBe(name.replace(' ', ''));
  });

  it('a new count keeps the link that has the focus', async () => {
    let tell: () => void = () => undefined;
    vi.mocked(notificationService.subscribeToNotifications).mockImplementation(((_id: string, listener: () => void) => {
      tell = listener;
      return { unsubscribe: vi.fn() };
    }) as never);
    await render(1);
    await waitFor(() => expect(bell().textContent).toContain('1'));
    const link = bell();
    link.focus();
    backend.onPath('/rest/v1/notifications', () => new Response(null, { status: 200, headers: { 'content-range': '*/2' } }));
    await act(async () => { tell(); });
    await waitFor(() => expect(bell().textContent).toContain('2'));
    expect(bell()).toBe(link);
    expect(document.activeElement).toBe(link);
  });

  it('a count that cannot be read, or of an account that left, is not shown', async () => {
    await render(4);
    await waitFor(() => expect(bell().textContent).toContain('4'));
    backend.onPath('/rest/v1/notifications', () => new Response(null, { status: 500 }));
    await act(async () => { await backend.signIn({ id: 'u-header-other', email: 'beto@example.com' }); });
    await waitFor(() => expect(bell().textContent).toBe(tr('nav.notifications', { ns: 'web' })));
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

// ============================================================
// TG-309: Escape closes the phone menu, and a route change without a reload
// (a Next link, Back, Forward) closes it and moves the active marker. The
// header stays mounted across those changes, so every test below acts on the
// same instance.
// ============================================================

const MENU_BUTTON_OPEN = () => tr('nav.open_menu', { ns: 'web' });
const MENU_BUTTON_CLOSE = () => tr('nav.close_menu', { ns: 'web' });

function menu(): Element | null {
  return document.querySelector('.nav-mobile-menu');
}

/** The disclosure button, open or closed. */
function menuButton(): HTMLButtonElement {
  const b = document.querySelector<HTMLButtonElement>('.nav-mobile-toggle button[aria-expanded]');
  if (!b) throw new Error('no menu button');
  return b;
}

async function keyDown(el: Element, key: string): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  await act(async () => {
    el.dispatchEvent(event);
  });
  return event;
}

/** Changes the route like a client navigation: the URL changes and the header is not remounted. */
async function navigate(path: string, how: 'push' | 'pop' = 'push'): Promise<void> {
  await act(async () => {
    if (how === 'push') window.history.pushState(null, '', path);
    else window.history.replaceState(null, '', path);
    route.set(path);
  });
}

/** Labels of the menu rows marked as the current page. */
function activeRows(): string[] {
  const m = menu();
  if (!m) throw new Error('the menu is closed');
  return Array.from(m.querySelectorAll<HTMLAnchorElement>('a'))
    .filter((a) => a.style.fontWeight === '600')
    .map((a) => (a.textContent ?? '').replace(/\s+/g, ' ').trim());
}

/**
 * Closes the menu with its button if it is still open, then opens it again,
 * so the marker check does not depend on the route change closing it.
 */
async function reopenMenu(): Promise<Element> {
  if (menu()) await press(getButton(MENU_BUTTON_CLOSE()));
  return openMenu();
}

async function renderSignedOutAt(path: string) {
  window.history.replaceState(null, '', path);
  route.set(path);
  await renderScreen(WebHeader);
  await waitFor(() => {
    if (!document.querySelector('a[href="/recargar"]')) throw new Error('flag not loaded');
  });
}

describe('phone menu: Escape and route changes (TG-309)', () => {
  it('Escape from a link inside the menu closes it and returns focus to the button', async () => {
    await renderSignedOutAt('/moto');
    const m = await openMenu();
    const moto = Array.from(m.querySelectorAll<HTMLAnchorElement>('a')).find((a) => a.getAttribute('href') === '/moto')!;
    moto.focus();
    const event = await keyDown(moto, 'Escape');
    expect(menu()).toBeNull();
    expect(menuButton().getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(menuButton());
    expect(event.defaultPrevented).toBe(true);
  });

  it('Escape from the button closes the menu and keeps focus on it; a second Escape is left alone', async () => {
    await renderSignedOutAt('/');
    await openMenu();
    const button = getButton(MENU_BUTTON_CLOSE());
    button.focus();
    await keyDown(button, 'Escape');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(menuButton());
    // Closed: the header does not take Escape any more.
    const second = await keyDown(menuButton(), 'Escape');
    expect(second.defaultPrevented).toBe(false);
    expect(menu()).toBeNull();
    // It reopens and Escape works again.
    await press(getButton(MENU_BUTTON_OPEN()));
    expect(menu()).not.toBeNull();
    await keyDown(menuButton(), 'Escape');
    expect(menu()).toBeNull();
  });

  it('leaves an Escape another control already handled, and other keys, alone', async () => {
    await renderSignedOutAt('/');
    const m = await openMenu();
    const link = m.querySelector('a')!;
    await keyDown(link, 'Tab');
    expect(menu()).not.toBeNull();
    const handled = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    handled.preventDefault();
    await act(async () => {
      link.dispatchEvent(handled);
    });
    expect(menu()).not.toBeNull();
  });

  it('a keyboard activation of the button (Enter or Space give a click) opens and closes it', async () => {
    await renderSignedOutAt('/');
    const button = menuButton();
    button.focus();
    await act(async () => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(menu()).not.toBeNull();
    expect(document.activeElement).toBe(menuButton());
    await act(async () => {
      menuButton().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }));
    });
    expect(menu()).toBeNull();
  });

  it('a route change closes the open menu without moving focus to the header', async () => {
    await renderSignedOutAt('/moto');
    await openMenu();
    const outside = document.createElement('button');
    document.body.append(outside);
    outside.focus();
    await navigate('/auto');
    expect(menu()).toBeNull();
    expect(document.activeElement).toBe(outside);
    outside.remove();
  });

  it('a rerender on the same path keeps the menu open', async () => {
    await renderSignedOutAt('/moto');
    await openMenu();
    await navigate('/moto', 'pop');
    expect(menu()).not.toBeNull();
  });

  it('after a route change, reopening marks the new page, not the old one', async () => {
    await renderSignedOutAt('/moto');
    await openMenu();
    expect(activeRows()).toEqual([tr('home.service_moto', { ns: 'web' })]);
    await navigate('/auto');
    await reopenMenu();
    expect(activeRows()).toEqual([tr('home.service_auto', { ns: 'web' })]);
  });

  it('Back and Forward move the marker with the route', async () => {
    await renderSignedOutAt('/moto');
    await navigate('/auto');
    await navigate('/moto', 'pop');
    await openMenu();
    expect(activeRows()).toEqual([tr('home.service_moto', { ns: 'web' })]);
    await navigate('/auto', 'pop');
    expect(menu()).toBeNull();
    await openMenu();
    expect(activeRows()).toEqual([tr('home.service_auto', { ns: 'web' })]);
  });

  it('a nested route marks its section; a path that only shares a prefix marks nothing', async () => {
    await renderSignedOutAt('/blog/primer-post');
    await openMenu();
    expect(activeRows()).toEqual([tr('nav.blog', { ns: 'web' })]);
    await navigate('/motoneta');
    await reopenMenu();
    expect(activeRows()).toEqual([]);
  });

  it('with a session: the marker follows the route, the wallet shortcut stays unmarked, and no auth work repeats', async () => {
    backend.onPath('/rest/v1/notifications', () =>
      new Response(null, { status: 200, headers: { 'content-range': '*/0' } }),
    );
    await backend.signIn({ id: 'u-header-309', email: 'ana@example.com' });
    window.history.replaceState(null, '', '/rides');
    route.set('/rides');
    const auth = getSupabaseClient().auth;
    const getSession = vi.spyOn(auth, 'getSession');
    const onAuth = vi.spyOn(auth, 'onAuthStateChange');
    const signOut = vi.spyOn(auth, 'signOut');
    const subscribe = vi.mocked(notificationService.subscribeToNotifications);
    await renderScreen(WebHeader);
    await waitFor(() => {
      if (!document.querySelector('nav.nav-desktop a[href="/rides"]')) throw new Error('session not loaded');
      if (!links(desktopNav()).some(([text]) => text === tr('recharge.nav', { ns: 'web' }))) throw new Error('flag not loaded');
    });
    const before = {
      getSession: getSession.mock.calls.length,
      onAuth: onAuth.mock.calls.length,
      subscribe: subscribe.mock.calls.length,
    };
    expect(before.subscribe).toBeGreaterThan(0);

    await openMenu();
    expect(activeRows()).toEqual([tr('nav.rides', { ns: 'web' })]);
    await navigate('/wallet');
    expect(menu()).toBeNull();
    await openMenu();
    // «Créditos» lights up on /wallet; «Recargar» opens the same page and does not.
    expect(activeRows()).toEqual([tr('nav.wallet', { ns: 'web' })]);
    await navigate('/rides', 'pop');
    await navigate('/wallet');

    expect(getSession.mock.calls.length).toBe(before.getSession);
    expect(onAuth.mock.calls.length).toBe(before.onAuth);
    expect(subscribe.mock.calls.length).toBe(before.subscribe);
    expect(signOut).not.toHaveBeenCalled();
    // Still signed in, and no login link appeared.
    expect(document.querySelector('a[href="/login"]')).toBeNull();
  });

  it('signed out, the login link stays visible across a route change and hides on /login', async () => {
    await renderSignedOutAt('/moto');
    expect(document.querySelector('a[href="/login"]')).not.toBeNull();
    await navigate('/auto');
    expect(document.querySelector('a[href="/login"]')).not.toBeNull();
    await navigate('/login');
    expect(document.querySelector('a[href="/login"]')).toBeNull();
  });
});

describe('phone menu: leaving it with the keyboard (TG-14)', () => {
  it('closes when the focus goes to the page, and stays while it moves inside the header', async () => {
    const outside = document.createElement('button');
    document.body.append(outside);
    try {
      await renderSignedOutAt('/moto');
      const rows = Array.from((await openMenu()).querySelectorAll('a'));
      await act(async () => rows[0]!.focus());
      await act(async () => rows.at(-1)!.focus());
      await act(async () => menuButton().focus());
      expect(menu()).not.toBeNull();
      // A tap on something that takes no focus, or another window: there is no new target.
      await act(async () => menuButton().blur());
      expect(menu()).not.toBeNull();

      await act(async () => rows.at(-1)!.focus());
      await act(async () => outside.focus());
      expect(menu()).toBeNull();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });
});
