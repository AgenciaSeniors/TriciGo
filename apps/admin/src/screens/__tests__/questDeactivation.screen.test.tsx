import { expect, it } from 'vitest';
import { press, renderScreen } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import type { Quest } from '@tricigo/types';
import QuestsPage from '@/app/quests/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

function activeQuest(id: string, title: string): Quest {
  return {
    id, title_es: title, title_en: title, description_es: '', description_en: '',
    quest_type: 'trip_count', target_value: 5, reward_cup: 100, is_active: true,
    start_date: '2020-01-01', end_date: '2099-12-31', created_at: '2020-01-01T00:00:00Z',
  };
}

function row(title: string) {
  const match = Array.from(document.querySelectorAll('tbody tr')).find(r => r.textContent?.includes(title));
  if (!match) throw new Error(`Missing quest: ${title}`);
  return match;
}

function deactivate(title: string) {
  const action = Array.from(row(title).querySelectorAll('button')).find(b => b.textContent === 'Desactivar');
  if (!action) throw new Error(`Cannot deactivate: ${title}`);
  return press(action);
}

it('keeps a rejected quest active and deactivates only the selected row on retry', async () => {
  const backend = installFakeSupabase();
  const first = activeQuest('first', 'Centro');
  const target = activeQuest('second', 'Costa');
  const path = '/rest/v1/driver_quests';
  const update = { method: 'PATCH', path: path + '?id=eq.second', body: { is_active: false } };
  const writes: { method: string; path: string; body: unknown }[] = [];
  const success = () => Array.from(document.querySelectorAll('[role="alert"]'))
    .filter(a => a.textContent?.includes('Misión desactivada'));

  backend.onPath(path, req => {
    if (req.method === 'GET') return restRowsResponse(req, [first, target]);
    const { method, path: url, body } = req;
    writes.push({ method, path: url, body });
    if (writes.length === 1) return json({ code: 'P0001', message: 'No se pudo desactivar' }, { status: 400 });
    if (url !== update.path || method !== 'PATCH') return json({}, { status: 400 });
    target.is_active = false;
    return new Response(null, { status: 204 });
  });
  await backend.signIn({ id: 'admin-1' });
  await renderScreen(() => <AdminToastProvider><QuestsPage /></AdminToastProvider>);

  await deactivate(target.title_es);
  expect(writes).toEqual([update]);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain('No se pudo desactivar');
  expect(success()).toHaveLength(0);
  expect(row(first.title_es).textContent).toContain('Desactivar');
  expect(row(target.title_es).textContent).toContain('Desactivar');

  await deactivate(target.title_es);
  expect(writes).toEqual([update, update]);
  expect(success()).toHaveLength(1);
  expect(row(target.title_es).textContent).toContain('Inactiva');
  expect(row(target.title_es).textContent).not.toContain('Desactivar');
  expect(row(first.title_es).textContent).toContain('Desactivar');
});
