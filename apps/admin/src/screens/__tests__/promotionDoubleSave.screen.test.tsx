import { act } from 'react';
import { expect, it, vi } from 'vitest';
import { getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import Promotions from '@/app/promotions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: 'admin', loading: false }) }));
vi.mock('@/components/ui/NotifyAllModal', () => ({ NotifyAllModal: () => null }));

// R1-01 of the review of #2023: the second click sent the edit again, and it answered "it changed".
it.each(['saved', 'rejected'])('two clicks on Save send one edit (%s)', async outcome => {
  const backend = installFakeSupabase();
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const row = {
    id: 'synthetic', code: 'DEMO', revision: 7, type: 'percentage_discount', discount_percent: 10,
    is_active: true, max_uses: null, current_uses: 0, created_at: '2026-01-01T00:00:00Z',
    valid_from: '2026-01-01T00:00:00Z', valid_until: null, is_public: true, notify_on_publish: false, notified_at: null,
  };
  backend.onPath('/rest/v1/promotions', async req => {
    if (req.method !== 'PATCH') return json([row]);
    await held;
    if (outcome === 'rejected') return json({ message: 'Valor rechazado' }, { status: 400 });
    const q = new URLSearchParams(req.path.split('?')[1]);
    const match = !q.has('revision') || q.get('revision') === 'eq.' + row.revision;
    if (match) Object.assign(row, req.body, { revision: row.revision + 1 });
    return q.has('select') ? restRowsResponse(req, match ? [row] : []) : new Response(null, { status: 204 });
  });
  const patches = () => backend.requests.filter(req => req.method === 'PATCH');

  await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
  await waitFor(() => expect(queryAllButtons('Editar').length).toBeGreaterThan(0));
  await press(queryAllButtons('Editar')[0]!);
  await typeInto(getField('∞'), '8');
  const save = getButton('Guardar');
  // Both in the same render, before the disabled state is drawn.
  await act(async () => { save.click(); save.click(); });
  await waitFor(() => expect(patches().length).toBeGreaterThan(0));
  try {
    for (const label of ['Guardar', 'Cancelar', 'Cerrar']) expect(getButton(label).matches(':disabled')).toBe(true);
    expect(queryAllButtons('Editar')).toHaveLength(0);
  } finally {
    release();
  }

  if (outcome === 'saved') {
    await waitFor(() => getByText('Promoción actualizada'));
    expect(screenText()).not.toContain('ya no existe');
    expect(row).toMatchObject({ max_uses: 8, revision: 8 });
  } else {
    await waitFor(() => expect(getButton('Guardar').matches(':disabled')).toBe(false));
    expect(getField('∞').value).toBe('8');
    expect(screenText()).not.toContain('Promoción actualizada');
  }
  expect(patches()).toHaveLength(1);
});
