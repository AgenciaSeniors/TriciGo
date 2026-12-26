// TG-138: «Disputas» and «Objetos perdidos» did not come back to the menu until somebody reloaded the
// panel: after turning their flag on (5 minute cache) and after one failed read. The real menu and the
// real page of feature flags, side by side as in the panel.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { advance, getButton, press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

const panel = vi.hoisted(() => ({ role: 'super_admin' as string }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/settings/feature-flags',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn(), back: vi.fn() }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: { href: string; children?: ReactNode }) => <a href={href} {...rest}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

import FeatureFlagsPage from '@/app/settings/feature-flags/page';
import { Sidebar } from '@/components/layout/Sidebar';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const PATH = '/rest/v1/feature_flags';

let backend: FakeSupabase;
let values: Record<string, unknown>;
/** Reads of the menu fail while it is true. The page reads every flag and is not affected. */
let menuDown: boolean;
let savesFail: boolean;

beforeEach(() => {
  panel.role = 'super_admin';
  values = { formal_disputes_enabled: false, lost_and_found_enabled: true };
  menuDown = false;
  savesFail = false;
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', () => json([]));
  backend.onPath(PATH, (req) => {
    const params = new URL(req.path, 'https://screen-test.invalid').searchParams;
    if (req.method === 'PATCH') {
      if (savesFail) return json({ message: 'denied' }, { status: 403 });
      values[params.get('id')!.replace('eq.', '')] = (req.body as { value: boolean }).value;
      return new Response(null, { status: 204 });
    }
    const only = /^(?:in\.\((.*)\)|eq\.(.*))$/.exec(params.get('key') ?? '')?.slice(1).find(Boolean)?.split(',').map((k) => k.replaceAll('"', ''));
    if (only && menuDown) return json({ message: 'upstream' }, { status: 503 });
    return restRowsResponse(req, Object.entries(values).filter(([key]) => !only || only.includes(key))
      .map(([key, value]) => ({ id: key, key, value, description: null })));
  });
});
afterEach(() => { vi.useRealTimers(); });

const inMenu = (href: string) => document.querySelector(`aside nav a[href="${href}"]`) !== null;
const menuReads = () => backend.requests.filter((r) => r.path.startsWith(PATH) && /[?&]key=/.test(r.path)).length;
const render = () => renderScreen(() => <AdminToastProvider><Sidebar /><FeatureFlagsPage /></AdminToastProvider>);
const flip = async (key: string, on: boolean) => {
  const label = Array.from(document.querySelectorAll('main *, body *')).find((el) => el.children.length === 0 && el.textContent === key)!;
  let row: HTMLElement | null = label.parentElement;
  while (row && !row.querySelector('[role="switch"]')) row = row.parentElement;
  await press(row!.querySelector<HTMLElement>('[role="switch"]')!);
  await press(getButton(at(on ? 'feature_flags.turn_on' : 'feature_flags.turn_off')));
};

describe('the entries of the menu that depend on a flag', () => {
  it('show with one read of both, and only the ones that are on', async () => {
    await render();
    await waitFor(() => expect(inMenu('/lost-found')).toBe(true));
    expect(inMenu('/disputes')).toBe(false);
    expect(menuReads()).toBe(1);
  });

  it('appear and go as soon as the flag is saved, without a reload', async () => {
    await render();
    await waitFor(() => expect(inMenu('/lost-found')).toBe(true));
    await flip('formal_disputes_enabled', true);
    await waitFor(() => expect(inMenu('/disputes')).toBe(true));
    await flip('lost_and_found_enabled', false);
    await waitFor(() => expect(inMenu('/lost-found')).toBe(false));
    expect(inMenu('/disputes')).toBe(true);
  });

  it('do not change when the save is refused', async () => {
    await render();
    await waitFor(() => expect(inMenu('/lost-found')).toBe(true));
    savesFail = true;
    await flip('lost_and_found_enabled', false);
    expect(inMenu('/lost-found')).toBe(true);
    expect(menuReads()).toBe(1);
  });

  it('come back by themselves after a read that failed', async () => {
    vi.useFakeTimers();
    menuDown = true;
    await render();
    await advance(1_000);
    expect(inMenu('/lost-found')).toBe(false);
    await advance(30_000);
    expect(menuReads()).toBe(2);
    menuDown = false;
    await advance(30_000);
    expect(inMenu('/lost-found')).toBe(true);
    await advance(120_000);
    expect(menuReads()).toBe(3);
  });

  it('a failed read after a change keeps what was known, and does not hide the entry', async () => {
    vi.useFakeTimers();
    await render();
    await advance(1_000);
    expect(inMenu('/lost-found')).toBe(true);
    menuDown = true;
    window.dispatchEvent(new Event('tricigo:feature-flags-changed'));
    await advance(1_000);
    expect(inMenu('/lost-found')).toBe(true);
  });

  it('a flag saved as text counts, and a missing one is off', async () => {
    values = { formal_disputes_enabled: 'true' };
    await render();
    await waitFor(() => expect(inMenu('/disputes')).toBe(true));
    expect(inMenu('/lost-found')).toBe(false);
  });

  it('a role that cannot open the page does not get it from the flag', async () => {
    panel.role = 'marketing';
    values = { formal_disputes_enabled: true, lost_and_found_enabled: true };
    await render();
    await waitFor(() => expect(menuReads()).toBe(1));
    const { canOpenPanelPath } = await import('@tricigo/utils/adminPanelAccess');
    await waitFor(() => expect(inMenu('/disputes')).toBe(canOpenPanelPath('marketing', '/disputes')));
    expect(inMenu('/settings')).toBe(false);
  });
});
