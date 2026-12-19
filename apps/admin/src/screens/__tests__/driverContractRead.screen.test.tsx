// TG-15 section 4. Inspect contract metadata and controls without generating or downloading a file.
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flush, getButton, press, queryAllButtons, renderScreen, screenText,
} from '@tricigo/screen-test/dom';
import {
  emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeSupabase,
} from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import DriverDetailPage from '@/app/drivers/[id]/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred, params } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole, id: 'profile-a' }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: panel.id }), useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const contracts = '/rest/v1/driver_contracts';
const roles = ['operator', 'admin', 'super_admin'] as const;
const label = (key: string) => tr('drivers.contract_' + key, { ns: 'admin' });
const sample = {
  driver_id: 'profile-a', contract_no: 'QA-ALPHA', accepted_at: '2026-01-02T01:15:00Z',
  pdf_es_path: 'fake/alpha-es.pdf', pdf_ro_path: 'fake/alpha-ro.pdf',
};
let backend: FakeSupabase;
const reads = () => backend.requests.filter(req => req.path.startsWith(contracts))
  .map(req => params(req).get('driver_id'));

function Page() {
  return <AdminToastProvider><DriverDetailPage /></AdminToastProvider>;
}

beforeEach(() => {
  panel.id = 'profile-a';
  panel.role = 'operator';
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/ops_vehicles', () => json({ vehicles: [] }));
  backend.onPath('/rest/v1/rpc/get_review_summary', () => json({ total_reviews: 0, average_rating: 5, top_tags: [] }));
  for (const table of ['driver_profiles', 'panel_driver_profiles']) {
    backend.onPath('/rest/v1/' + table, req => {
      const id = params(req).get('id')?.slice(3);
      const full_name = id === 'profile-a' ? 'Muestra Alfa' : 'Muestra Beta';
      return restRowsResponse(req, [{
        id, user_id: 'user-' + id, full_name, status: 'approved', created_at: '2025-12-01T12:00:00Z',
        rating_avg: 5, total_rides_completed: 4, acceptance_rate: 90, match_score: 80, is_financially_eligible: true,
        users: { full_name, phone: '0000000000', email: null, wallet_accounts: [] },
      }]);
    });
  }
  backend.onPath(contracts, req => restRowsResponse(req, [sample]));
});

afterEach(() => {
  for (const req of backend.requests) {
    if (req.method === 'POST') {
      expect(req.path).toMatch(/^\/rest\/v1\/rpc\/(ops_vehicles|ops_account_history|get_review_summary|get_review_tag_summary)$/);
    } else {
      expect(['GET', 'HEAD']).toContain(req.method);
      expect(req.path).toMatch(/^\/rest\/v1\//);
    }
  }
});

describe('driver contract metadata', () => {
  it.each(roles)('%s reads the selected profile and both available languages with the Cuba date', async role => {
    panel.role = role;
    await renderScreen(Page);
    expect(reads()).toEqual(['eq.profile-a']);
    expect(screenText()).toContain(sample.contract_no);
    expect(screenText()).toMatch(/Aceptado: 01 ene 2026,? 20:15/);
    expect(getButton(label('download_es'))).toBeDefined();
    expect(getButton(label('download_ro'))).toBeDefined();
    expect(queryAllButtons(label('generate'))).toHaveLength(0);
    expect(screenText()).not.toContain(sample.pdf_es_path);
    expect(screenText()).not.toContain(sample.pdf_ro_path);
  });

  it.each(['es', 'ro'])('offers only the uploaded %s document when the other path is null', async language => {
    const absent = language === 'es' ? 'ro' : 'es';
    backend.onPath(contracts, req => restRowsResponse(req, [{ ...sample, ['pdf_' + absent + '_path']: null }]));
    await renderScreen(Page);
    expect(getButton(label('download_' + language))).toBeDefined();
    expect(queryAllButtons(label('download_' + absent))).toHaveLength(0);
    expect(screenText()).not.toContain(label('missing'));
  });

  it.each(roles)('%s sees a missing contract only after an empty read succeeds', async role => {
    panel.role = role;
    const pending = deferred();
    backend.onPath(contracts, () => pending.promise);
    await renderScreen(Page);
    expect(screenText()).not.toContain(label('missing'));
    expect(queryAllButtons(label('generate'))).toHaveLength(0);
    pending.release(json([]));
    await flush();
    expect(reads()).toEqual(['eq.profile-a']);
    expect(screenText()).toContain(label('missing'));
    expect(getButton(label('generate'))).toBeDefined();
    expect(queryAllButtons(label('download_es'))).toHaveLength(0);
    expect(queryAllButtons(label('download_ro'))).toHaveLength(0);
  });

  it('loads the marketing record without querying contracts or presenting document controls', async () => {
    panel.role = 'marketing';
    await renderScreen(Page);
    expect(screenText()).toContain('Muestra Alfa');
    expect(reads()).toEqual([]);
    expect(screenText()).not.toContain(label('section'));
    expect(screenText()).not.toContain(sample.contract_no);
    for (const key of ['download_es', 'download_ro', 'generate']) {
      expect(queryAllButtons(label(key))).toHaveLength(0);
    }
  });

  it('removes the old contract while the next profile is pending', async () => {
    const next = deferred();
    backend.onPath(contracts, req => params(req).get('driver_id') === 'eq.profile-b'
      ? next.promise : restRowsResponse(req, [sample]));
    function SwitchProfile() {
      const [id, setId] = useState('profile-a');
      panel.id = id;
      return <><button onClick={() => setId('profile-b')}>Beta</button><Page /></>;
    }
    await renderScreen(SwitchProfile);
    expect(screenText()).toContain(sample.contract_no);
    await press(getButton('Beta'));
    expect(reads()).toEqual(['eq.profile-a', 'eq.profile-b']);
    expect(screenText()).not.toContain(sample.contract_no);
    expect(queryAllButtons(label('download_es'))).toHaveLength(0);
    next.release(json([{ ...sample, driver_id: 'profile-b', contract_no: 'QA-BETA', pdf_es_path: null }]));
    await flush();
    expect(screenText()).toContain('Muestra Beta');
    expect(screenText()).toContain('QA-BETA');
    expect(queryAllButtons(label('download_es'))).toHaveLength(0);
  });
  it.each(roles)('%s distinguishes a refused read from an absent contract', async role => {
    panel.role = role;
    backend.onPath(contracts, () => json({ code: '42501', message: 'Synthetic read failure' }, { status: 403 }));
    await renderScreen(Page);
    expect(reads()).toEqual(['eq.profile-a']);
    expect(screenText()).toContain('Muestra Alfa');
    expect(screenText()).not.toContain(label('missing'));
    expect(queryAllButtons(label('generate'))).toHaveLength(0);
    expect(screenText()).toContain(label('unavailable'));
    expect(getButton(label('retry'))).toBeDefined();
  });

  it('shows the contract after a retry succeeds', async () => {
    let calls = 0;
    backend.onPath(contracts, req => (++calls === 1
      ? json({ code: '42501', message: 'Synthetic read failure' }, { status: 403 })
      : restRowsResponse(req, [sample])));
    await renderScreen(Page);
    expect(screenText()).toContain(label('unavailable'));
    await press(getButton(label('retry')));
    await flush();
    expect(reads()).toEqual(['eq.profile-a', 'eq.profile-a']);
    expect(screenText()).toContain(sample.contract_no);
    expect(screenText()).not.toContain(label('unavailable'));
    expect(queryAllButtons(label('retry'))).toHaveLength(0);
    expect(queryAllButtons(label('generate'))).toHaveLength(0);
  });

  it('keeps a late retry for the previous profile off the next profile', async () => {
    const retry = deferred();
    let alphaCalls = 0;
    backend.onPath(contracts, req => {
      if (params(req).get('driver_id') === 'eq.profile-b') return json([]);
      return ++alphaCalls === 1
        ? json({ code: '42501', message: 'Synthetic read failure' }, { status: 403 })
        : retry.promise;
    });
    function SwitchProfile() {
      const [id, setId] = useState('profile-a');
      panel.id = id;
      return <><button onClick={() => setId('profile-b')}>Beta</button><Page /></>;
    }
    await renderScreen(SwitchProfile);
    await press(getButton(label('retry')));
    expect(screenText()).not.toContain(label('unavailable'));
    expect(queryAllButtons(label('generate'))).toHaveLength(0);
    await press(getButton('Beta'));
    await flush();
    expect(screenText()).toContain('Muestra Beta');
    expect(screenText()).toContain(label('missing'));
    retry.release(json([sample]));
    await flush();
    expect(reads()).toEqual(['eq.profile-a', 'eq.profile-a', 'eq.profile-b']);
    expect(screenText()).not.toContain(sample.contract_no);
    expect(screenText()).toContain(label('missing'));
    expect(getButton(label('generate'))).toBeDefined();
  });
});
