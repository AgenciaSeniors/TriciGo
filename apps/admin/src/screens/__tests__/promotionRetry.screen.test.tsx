import { expect, it, vi } from 'vitest';
import { getButton, getField, press, queryAllButtons, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import Promotions from '@/app/promotions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const role = vi.hoisted(() => ({ current: 'marketing' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: role.current, loading: false }) }));
vi.mock('@/components/ui/NotifyAllModal', () => ({
  NotifyAllModal: ({ notice }: { notice: unknown }) => notice ? <div>OFFER_SEEN</div> : null,
}));

for (const scenario of ['unchanged', 'new terms', 'paused', 'unrelated rejection', 'deleted', 'deleted on retry', 'missing revision', 'notified']) {
  it.each(['marketing', 'admin', 'super_admin'])(scenario + ' during retry as %s', async current => {
    role.current = current;
    const backend = installFakeSupabase();
    let attempts = 0;
    const row = {
      id: 'synthetic', code: 'DEMO', revision: 7, type: 'percentage_discount',
      discount_percent: 10, is_active: true, max_uses: null, current_uses: 0,
      created_at: '2026-01-01T00:00:00Z', valid_from: '2026-01-01T00:00:00Z',
      valid_until: null, is_public: true, notify_on_publish: true, notified_at: null,
    };
    backend.onPath('/rest/v1/promotions', req => {
      if (req.method === 'GET') return json([row]);
      if (req.method !== 'PATCH') return json({}, { status: 400 });
      attempts++;
      if (scenario === 'deleted') return json([]);
      if (scenario === 'notified') return json([{ ...row, max_uses: 8, notified_at: row.created_at }]);
      if (scenario === 'missing revision') return json({ code: 'PGRST204', message: "Could not find 'revision' in the schema cache" }, { status: 400 });
      if (attempts === 1) {
        if (scenario === 'unrelated rejection') return json({ message: 'Invalid value' }, { status: 400 });
        if (scenario === 'new terms') Object.assign(row, { revision: 8, discount_percent: 20 });
        if (scenario === 'paused') row.is_active = false;
        return json({ code: 'PGRST204', message: "Could not find 'first_ride_only' in the schema cache" }, { status: 400 });
      }
      if (scenario === 'deleted on retry') return json([]);
      const q = new URLSearchParams(req.path.split('?')[1]);
      const match = q.get('id') === 'eq.synthetic'
        && (!q.has('revision') || q.get('revision') === 'eq.' + row.revision)
        && (!q.has('is_active') || q.get('is_active') === 'eq.' + row.is_active);
      if (match) Object.assign(row, req.body);
      return q.has('select') ? restRowsResponse(req, match ? [row] : []) : new Response(null, { status: 204 });
    });
    await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
    await press(queryAllButtons('Editar')[0]!);
    await typeInto(getField('∞'), '8');
    await press(getButton('Guardar'));
    const patches = backend.requests.filter(req => req.method === 'PATCH');
    expect(attempts).toBe(['deleted', 'notified', 'missing revision', 'unrelated rejection'].includes(scenario) ? 1 : 2);
    for (const patch of patches) {
      const q = new URLSearchParams(patch.path.split('?')[1]);
      expect.soft([q.get('id'), q.get('revision'), q.get('is_active'), q.has('select')])
        .toEqual(['eq.synthetic', 'eq.7', 'eq.true', true]);
    }
    expect(patches[0]?.body).toMatchObject({ max_uses: 8, is_active: true, first_ride_only: false });
    if (attempts === 2) {
      expect(patches[1]?.body).not.toHaveProperty('first_ride_only');
      expect(patches[1]?.body).not.toHaveProperty('is_public');
    }
    expect({
      discount: row.discount_percent, active: row.is_active, cap: row.max_uses,
      success: screenText().includes('Promoción actualizada'), offer: screenText().includes('OFFER_SEEN'),
    }).toEqual({
      discount: scenario === 'new terms' ? 20 : 10, active: scenario !== 'paused',
      cap: scenario === 'unchanged' ? 8 : null, success: scenario === 'unchanged' || scenario === 'notified', offer: scenario === 'unchanged',
    });
  });
}
