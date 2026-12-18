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
    expect(document.querySelector('[role="status"][aria-label="Cargando datos"]')).not.toBeNull();
    expect(screenText()).not.toContain('Cargando...');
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
});
