// ============================================================
// Panel: the header and the menu (TG-148, N4).
//
// The header sits on every page of the panel. A 2026-12-08 audit found that it
// promised things it did not do: a search box that searched nothing, a
// province selector that filtered nothing, its own list of page names that
// disagreed with the menu (English routes, the raw id as the title of a
// detail page) and an "En turno" label next to a switch that was off.
//
// These tests render the real Header and Sidebar. What Next.js and the
// session provide (pathname, router, the signed-in user, the panel role) is
// mocked; the support shift switch talks to the fake backend over HTTP.
// ============================================================

import { readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { i18n } from '@tricigo/i18n';

const nav = vi.hoisted(() => ({ pathname: '/' }));
const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));

vi.mock('next/navigation', () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/panelRole', () => ({
  usePanelRole: () => ({ role: panel.role, loading: false }),
}));

vi.mock('@/lib/useAdminUser', () => ({
  useAdminUser: () => ({ user: null, userId: 'admin-1', email: 'ops@tricigo.com', loading: false }),
}));

// The bell has its own data (metrics, SOS alerts in realtime); it is not what these tests are about.
vi.mock('@/components/layout/NotificationBell', () => ({ NotificationBell: () => null }));

import { BottomNav } from '@/components/layout/BottomNav';
import { Header } from '@/components/layout/Header';
import { Sidebar } from '@/components/layout/Sidebar';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const admin = (key: string) => tr(key, { ns: 'admin' });

function Shell() {
  return (
    <AdminToastProvider>
      <Sidebar />
      <Header />
    </AdminToastProvider>
  );
}

function HeaderOnly() {
  return (
    <AdminToastProvider>
      <Header />
    </AdminToastProvider>
  );
}

async function renderAt(pathname: string) {
  nav.pathname = pathname;
  return renderScreen(Shell);
}

/** Just the header: the loops over every page render it some 60 times. */
async function renderHeaderAt(pathname: string) {
  nav.pathname = pathname;
  return renderScreen(HeaderOnly);
}

// The loops below render a page per route; under a busy CI runner that takes more than vitest's 5 s.
const LOOP_TIMEOUT_MS = 60_000;

function header(): HTMLElement {
  const el = document.querySelector('header');
  if (!el) throw new Error('no header');
  return el;
}

/** Every title the header shows (desktop and phone): they all have to say the same. */
function headerTitles(): string[] {
  return Array.from(header().querySelectorAll('h1')).map((h) => (h.textContent ?? '').trim());
}

/** The element's text nodes, one space between them (textContent glues «Sistema» and «Ajustes»). */
function textOf(el: HTMLElement): string {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const parts: string[] = [];
  while (walker.nextNode()) parts.push(walker.currentNode.textContent ?? '');
  return parts.join(' ');
}

function menuLinks(): HTMLAnchorElement[] {
  return Array.from(document.querySelectorAll<HTMLAnchorElement>('aside nav a[href]'));
}

function menuGroupTitles(): string[] {
  return Array.from(document.querySelectorAll('aside nav h3')).map((h) => (h.textContent ?? '').trim());
}

const linkText = (a: HTMLAnchorElement) => (a.textContent ?? '').trim();

let backend: FakeSupabase;
let onShift: boolean;

beforeEach(() => {
  backend = installFakeSupabase();
  panel.role = 'super_admin';
  nav.pathname = '/';
  onShift = false;
  backend.onPath('/rest/v1/rpc/ops_support_shift_status', () =>
    json({
      me: { on_shift: onShift, whatsapp_phone: '+5351234567', shift_started_at: null, missed_in_a_row: 0 },
      on_shift: [],
      suggested_whatsapp: null,
    }),
  );
  backend.onPath('/rest/v1/rpc/ops_set_support_shift', (req) => {
    onShift = (req.body as { p_on?: boolean }).p_on ?? !onShift;
    return json({ handed_over: 0, kept: 0, picked_up: 0 });
  });
  backend.onPath('/rest/v1/promotions', () => json([]));
});

describe('panel landmarks (TG-15)', () => {
  // The panel ships Spanish. The other two languages exercise the shared catalogs.
  it.each([
    ['es', 'super_admin', 'Encabezado del panel', 'Navegación móvil'],
    ['es', 'admin', 'Encabezado del panel', 'Navegación móvil'],
    ['es', 'operator', 'Encabezado del panel', 'Navegación móvil'],
    ['es', 'marketing', 'Encabezado del panel', 'Navegación móvil'],
    ['en', 'operator', 'Admin header', 'Mobile navigation'],
    ['pt', 'marketing', 'Cabeçalho do painel', 'Navegação móvel'],
  ])('names both landmarks in %s for %s', async (language, role, bannerName, navName) => {
    panel.role = role;
    nav.pathname = role === 'marketing' ? '/launch-pulse' : '/';
    await i18n.changeLanguage(language);
    try {
      const screen = await renderScreen(() => (
        <AdminToastProvider>
          <Header />
          <BottomNav />
        </AdminToastProvider>
      ));
      const mobile = document.querySelector('nav')!;
      expect.soft(header().getAttribute('aria-label')).toBe(bannerName);
      expect.soft(mobile.getAttribute('aria-label')).toBe(navName);
      const current = mobile.querySelectorAll('a[aria-current="page"]');
      expect(current).toHaveLength(1);
      expect(current[0]!.getAttribute('href')).toBe(nav.pathname);
      await screen.unmount();
    } finally {
      await i18n.changeLanguage('es');
    }
  });
});

describe('header: one name per page, taken from the menu', () => {
  it('titles each page with the name its menu entry shows', async () => {
    const first = await renderAt('/');
    const entries = menuLinks().map((a) => ({ href: a.getAttribute('href')!, label: linkText(a) }));
    await first.unmount();
    // Every page of the menu is there for a super admin.
    expect(entries.length).toBeGreaterThanOrEqual(40);

    const mismatches: string[] = [];
    for (const { href, label } of entries) {
      const screen = await renderHeaderAt(href);
      const titles = headerTitles();
      if (titles.length === 0 || titles.some((t) => t !== label)) {
        mismatches.push(`${href}: menu "${label}", header ${JSON.stringify(titles)}`);
      }
      await screen.unmount();
    }
    expect(mismatches).toEqual([]);
  }, LOOP_TIMEOUT_MS);

  it('gives every page of the panel a name, never a route or an id', async () => {
    const appDir = join(__dirname, '..', '..', 'app');
    const routes = pageRoutes(appDir).filter((r) => !PUBLIC_PAGES.some((p) => r === p || r.startsWith(`${p}/`)));
    // 58 pages with a header, plus the design preview: a broken scan must not pass empty.
    expect(routes.length).toBeGreaterThanOrEqual(58);

    const id = '7c1e9a40-2b6d-4f3e-9d58-a1b2c3d4e5f6';
    // What the header says at an address that is no page; on master the key does not exist yet.
    const notFound = i18n.exists('header.page.not_found', { ns: 'admin', lng: 'es' }) ? admin('header.page.not_found') : '\u0000';
    const bad: string[] = [];
    for (const route of routes) {
      const pathname = route.replace(/\[[^\]]+\]/g, id);
      const screen = await renderHeaderAt(pathname);
      const titles = headerTitles();
      const text = textOf(header());
      const segments = pathname.split('/').filter(Boolean);
      const leaked = segments.filter(
        (s) => s !== id && (hasWord(text, s) || titles.some((t) => hasWord(t, s.replace(/[-_]/g, ' ')))),
      );
      if (titles.length === 0 || titles.some((t) => t === '')) bad.push(`${route}: no title`);
      else if (titles.some((t) => I18N_KEY.test(t))) bad.push(`${route}: shows a translation key (${JSON.stringify(titles)})`);
      else if (titles.includes(notFound)) bad.push(`${route}: has no name of its own (${JSON.stringify(titles)})`);
      else if (text.includes(id.slice(0, 8))) bad.push(`${route}: shows the id (${JSON.stringify(titles)})`);
      else if (leaked.length > 0) bad.push(`${route}: shows the route "${leaked.join('/')}" (${JSON.stringify(titles)})`);
      await screen.unmount();
    }
    expect(bad).toEqual([]);
  }, LOOP_TIMEOUT_MS);
});

describe('header: detail pages', () => {
  const id = '9b1f0c2e-5d1a-4c47-9a3e-0f7c2d8e6a11';
  const cases: Array<[string, string, string]> = [
    [`/rides/${id}`, 'header.detail.ride', 'sidebar.rides'],
    [`/drivers/${id}`, 'header.detail.driver', 'sidebar.drivers'],
    [`/users/${id}`, 'header.detail.user', 'sidebar.users'],
    [`/incidents/${id}`, 'header.detail.incident', 'sidebar.incidents'],
    [`/cancellations/${id}`, 'header.detail.case', 'sidebar.cancellations'],
    [`/businesses/${id}`, 'header.detail.business', 'sidebar.businesses'],
  ];

  it.each(cases)('%s is titled with what it shows, under its list, without the id', async (pathname, titleKey, listKey) => {
    await renderAt(pathname);
    const text = header().textContent ?? '';
    expect(text).not.toContain(id.slice(0, 8));
    expect(headerTitles()).not.toHaveLength(0);
    for (const title of headerTitles()) expect(title).toBe(admin(titleKey));
    expect(text).toContain(admin(listKey));
  });

  it('the assist page of a ride is under that ride', async () => {
    await renderAt(`/rides/${id}/assist`);
    const text = header().textContent ?? '';
    expect(text).not.toContain(id.slice(0, 8));
    expect(headerTitles()).not.toHaveLength(0);
    for (const title of headerTitles()) expect(title).toBe(admin('header.page.ride_assist'));
    expect(text).toContain(admin('sidebar.rides'));
    expect(text).toContain(admin('header.detail.ride'));
  });
});

describe('header: an address that is no page', () => {
  it('says the page was not found instead of showing the address', async () => {
    await renderAt('/no-such-page/9b1f0c2e');
    for (const title of headerTitles()) expect(title).toBe(admin('header.page.not_found'));
    expect(header().textContent).not.toContain('no-such-page');
  });
});

describe('header: no controls that do nothing', () => {
  it('has no search box until there is a search', async () => {
    await renderAt('/rides');
    expect(header().querySelector('input')).toBeNull();
    expect(header().querySelector('[role="searchbox"]')).toBeNull();
    expect(header().querySelector('kbd')).toBeNull();
  });

  it('has no province selector until the panel filters by province', async () => {
    await renderAt('/live-map');
    expect(header().querySelector('[aria-haspopup="listbox"]')).toBeNull();
    expect(header().textContent).not.toContain('Todo Cuba');
  });
});

describe('header: the support shift switch reads as a switch', () => {
  it('says what turning it on does while it is off, and that you are on shift once it is on', async () => {
    panel.role = 'admin';
    await renderAt('/');
    const sw = await waitFor(() => {
      const el = header().querySelector<HTMLElement>('[role="switch"]');
      if (!el) throw new Error('no shift switch yet');
      return el;
    });

    expect(sw.getAttribute('aria-checked')).toBe('false');
    // Off, it must not read like the status "En turno".
    expect((sw.textContent ?? '').trim()).not.toBe(admin('ride_assist.shift_label'));
    expect((sw.textContent ?? '').trim()).toBe(admin('ride_assist.shift_label_off'));
    // The visible words are part of the switch's name (WCAG 2.5.3).
    expect(sw.getAttribute('aria-label')!.toLowerCase()).toContain(admin('ride_assist.shift_label_off').toLowerCase());

    await press(sw);
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'));
    expect((sw.textContent ?? '').trim()).toBe(admin('ride_assist.shift_label'));
    expect(sw.getAttribute('aria-label')!.toLowerCase()).toContain(admin('ride_assist.shift_label').toLowerCase());
  });

  it('shows its words on a phone too, off and on', async () => {
    panel.role = 'admin';
    await renderAt('/');
    const sw = await waitFor(() => {
      const el = header().querySelector<HTMLElement>('[role="switch"]');
      if (!el) throw new Error('no shift switch yet');
      return el;
    });
    // textContent also counts hidden text, and the tests load no CSS: look for the classes that hide it.
    const hiding = (words: string) => {
      const label = [...sw.querySelectorAll<HTMLElement>('span')].find((el) => el.textContent?.trim() === words);
      if (!label) throw new Error(`no label «${words}»`);
      const found: string[] = [];
      for (let el: HTMLElement | null = label; el && el !== header(); el = el.parentElement) {
        found.push(...[...el.classList].filter((c) => /^(max-\w+:)?(hidden|invisible|sr-only)$/.test(c)));
      }
      return found;
    };

    expect(hiding(admin('ride_assist.shift_label_off'))).toEqual([]);
    await press(sw);
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'));
    expect(hiding(admin('ride_assist.shift_label'))).toEqual([]);
  });
});

describe('menu: one distinct, accurate name per entry', () => {
  it('names each entry and each group once', async () => {
    await renderAt('/');
    const names = [...menuGroupTitles(), ...menuLinks().map(linkText)];
    const seen = new Map<string, number>();
    for (const n of names) seen.set(n.toLocaleLowerCase('es'), (seen.get(n.toLocaleLowerCase('es')) ?? 0) + 1);
    expect([...seen].filter(([, count]) => count > 1).map(([n]) => n)).toEqual([]);
  });

  it('calls a driver "conductor" everywhere, keeps "aliados" for one thing and names the anti-collusion page for what it is', async () => {
    await renderAt('/');
    const links = menuLinks();
    const labels = links.map(linkText);
    expect(labels.filter((l) => /chofer/i.test(l))).toEqual([]);
    expect(labels.filter((l) => /aliad/i.test(l))).toHaveLength(1);
    const collusion = links.find((a) => a.getAttribute('href') === '/cancellations');
    expect(collusion && linkText(collusion)).toMatch(/colusi/i);
    // Spanish names, not the English or internal ones the menu had.
    expect(labels.filter((l) => /\b(dashboard|home|pois?)\b/i.test(l))).toEqual([]);
  });
});

/** `text` has `word` as a whole word, case included: «Antifraude» does not show the route `fraud`. */
function hasWord(text: string, word: string): boolean {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'u').test(text);
}

/** What i18next shows for a key that is missing: `settings_hub.section_weather_title`. */
const I18N_KEY = /^[a-z0-9_]+(\.[a-z0-9_]+)+$/;

// Pages outside the panel shell: no header there (AdminShell's isAuthPage).
const PUBLIC_PAGES = ['/login', '/forgot-password', '/reset-password', '/sin-acceso', '/invitacion'];

/** `src/app/**​/page.tsx` as routes: `rides/[id]/page.tsx` → `/rides/[id]`. */
function pageRoutes(appDir: string): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name === 'page.tsx') {
        const rel = relative(appDir, dir).split(sep).join('/');
        out.push(rel ? `/${rel}` : '/');
      }
    }
  };
  walk(appDir);
  return out.sort();
}
