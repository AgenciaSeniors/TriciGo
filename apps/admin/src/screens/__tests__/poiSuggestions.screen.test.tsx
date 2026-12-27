// TG-155: /pois/submissions in the redesign: a loading skeleton, an empty
// state that names the filter, and texts from admin.json.
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, press, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  useParams: () => ({}),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => '/pois/submissions',
}));
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a> }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'super_admin', loading: false }) }));

import SubmissionsPage from '@/app/pois/submissions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const at = (key: string, options: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...options });
const Page = () => <AdminToastProvider><SubmissionsPage /></AdminToastProvider>;
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase(); backend.onPath('/rest/v1/', emptyRestResponse);
  await backend.signIn({ id: '99999999-9999-4999-8999-999999999999' });
});

describe('suggested places page', () => {
  it('shows a skeleton while the list loads', async () => {
    backend.onPath('/rest/v1/rpc/list_poi_submissions', () => new Promise(() => {}));
    await renderScreen(Page);
    const status = document.querySelector('.admin-card [role="status"]')!;
    expect(status.querySelector('.animate-pulse')).not.toBeNull();
    // The words are for a screen reader only.
    const words = [...status.children].find((el) => el.textContent === at('common.loading'))!;
    expect(words.className).toBe('sr-only');
  });

  it('says which filter is empty, and offers the other tabs', async () => {
    backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json([]));
    await renderScreen(Page);
    await waitFor(() => expect(screenText()).toContain(at('poi_suggestions_page.empty_pending')));
    await press(getButton(at('poi_suggestions_page.tab_approved')));
    await waitFor(() => expect(screenText()).toContain(at('poi_suggestions_page.empty_approved')));
    await press(getButton(at('poi_suggestions_page.tab_all')));
    await waitFor(() => expect(screenText()).toContain(at('poi_suggestions_page.empty_all')));
    expect(screenText()).not.toMatch(/sugerencias {2}todavía/);
  });

  it('uses the page header of the redesign', async () => {
    backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json([]));
    await renderScreen(Page);
    const h1 = document.querySelector('h1')!;
    expect(h1.textContent).toBe(at('poi_suggestions_page.title'));
    expect(h1.className).toContain('font-display');
  });

  it('keeps the suggestion date visible at every width (R2)', async () => {
    backend.onPath('/rest/v1/rpc/list_poi_submissions', () => json([{
      id: 'p1', name: 'Café Ejemplo', notes: null, rejection_reason: null, tricigo_category: 'restaurant',
      lat: 23.13, lng: -82.36, address: 'Calle 23', submitted_by: '11111111-1111-4111-8111-111111111111',
      submitter_role: 'customer', created_at: '2026-12-10T15:00:00Z', status: 'pending', promoted_poi_id: null,
    }]));
    await renderScreen(Page);
    const dateText = await waitFor(() => {
      const found = [...document.querySelectorAll('span, p, div')].filter((el) => el.children.length === 0 && /10 dic 2026/.test(el.textContent ?? ''));
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    for (const width of [375, 768, 820, 1023, 1024]) {
      expect(dateText.some((el) => shownAt(el, width)), `date at ${width}px`).toBe(true);
    }
  });
});

const BREAKPOINTS: [string, number][] = [['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280]];
/** Reads Tailwind's display classes up the tree: is the element shown at this viewport width? */
function shownAt(el: Element, width: number): boolean {
  for (let node: Element | null = el; node; node = node.parentElement) {
    const classes = (node.getAttribute('class') ?? '').split(/\s+/);
    let hidden = classes.includes('hidden');
    for (const [bp, min] of BREAKPOINTS) {
      if (width < min) continue;
      if (classes.includes(`${bp}:hidden`)) hidden = true;
      else if (classes.some((c) => new RegExp(`^${bp}:(block|flex|grid|table|table-cell|table-row|inline|inline-flex|inline-block)$`).test(c))) hidden = false;
    }
    if (hidden) return false;
  }
  return true;
}
