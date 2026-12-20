import { describe, expect, it, vi } from 'vitest';
import { press, queryAllButtons, renderScreen, selectOption, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import CampaignsPage from '@/app/campaigns/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/lib/useAdminUser', () => ({ useAdminUser: () => ({ userId: 'admin-1', loading: false }) }));

const codes = [
  { id: 'promo-1', code: 'UNO', type: 'percentage_discount' },
  { id: 'promo-2', code: 'OTRO', type: 'percentage_discount' },
];

function picker() {
  return Array.from(document.querySelectorAll('select')).find((s) =>
    Array.from(s.options).some((o) => o.textContent === 'Sin promoción'),
  )!;
}

async function open(rows: typeof codes | null) {
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => restRowsResponse(req, []));
  backend.onPath('/rest/v1/promotions', (req) =>
    rows === null ? json({ message: 'Unavailable' }, { status: 403 }) : restRowsResponse(req, rows),
  );
  await backend.signIn({ id: 'admin-1' });
  await renderScreen(() => (
    <AdminToastProvider>
      <CampaignsPage />
    </AdminToastProvider>
  ));
  await press(queryAllButtons('Nueva campaña')[0]!);
  await waitFor(() => expect(backend.requests.some((r) => r.path.startsWith('/rest/v1/promotions?'))).toBe(true));
  return backend;
}

describe('Campaign promotion selection before submit (TG-142)', () => {
  it('requests active codes, selects the second code by ID and clears it without submitting', async () => {
    const backend = await open(codes);
    const read = backend.requests.find((r) => r.path.startsWith('/rest/v1/promotions?'))!;
    expect(new URLSearchParams(read.path.split('?')[1]).get('is_active')).toBe('eq.true');
    await waitFor(() => expect(picker().options).toHaveLength(3));
    expect(picker().value).toBe('');
    await selectOption(picker(), 'promo-2');
    expect(picker().value).toBe('promo-2');
    expect(picker().selectedOptions[0]?.textContent).toContain('OTRO');
    await selectOption(picker(), '');
    expect(picker().selectedOptions[0]?.textContent).toBe('Sin promoción');
    expect(backend.requests.filter((r) => r.path.startsWith('/rest/v1/campaigns') && r.method !== 'GET')).toEqual([]);
    expect(backend.calls('send-campaign')).toHaveLength(0);
  });

  it.each(['empty', 'rejected'])('offers no code when the list read is %s', async (result) => {
    const backend = await open(result === 'rejected' ? null : []);
    expect(backend.inFlight('/rest/v1/promotions')).toBe(0);
    expect(Array.from(picker().options, (o) => o.value)).toEqual(['']);
    expect(backend.calls('send-campaign')).toHaveLength(0);
  });
});
