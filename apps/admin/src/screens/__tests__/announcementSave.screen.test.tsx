import { expect, it } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import Announcements from '@/app/announcements/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const table = '/rest/v1/home_announcements';
const stamp = '2026-01-05T12:00:00.000Z';

function title() {
  const input = getByText('Título').closest('label')?.querySelector('input');
  if (!input) throw new Error('Missing title input');
  return input;
}

it.each(['POST', 'PATCH'])('retries a rejected announcement %s only on a new Save', async (method) => {
  const creating = method === 'POST';
  const backend = installFakeSupabase();
  const rows: Record<string, unknown>[] = creating ? [] : [{
    id: 'saved', title_es: 'Antes', city_id: 'city-a', is_active: false,
    notify_on_publish: false, notified_at: null, priority: 0, created_at: stamp, updated_at: stamp,
  }];
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  let rejectFirst = true;
  backend.onPath(table, async (req) => {
    if (req.method === 'GET') return restRowsResponse(req, rows);
    await pending;
    if (rejectFirst) {
      rejectFirst = false;
      return json({ message: 'Guardado rechazado', code: 'XX000' }, { status: 400 });
    }
    if (creating) {
      const row = { id: 'new', created_at: stamp, updated_at: stamp, ...(req.body as object) };
      rows.push(row);
      return restRowsResponse(req, [row]);
    }
    rows[0] = { ...rows[0], ...(req.body as object) };
    return new Response(null, { status: 204 });
  });
  const writes = () => backend.requests.filter((r) => r.method !== 'GET');
  await renderScreen(() => <AdminToastProvider><Announcements /></AdminToastProvider>);
  const action = creating ? 'Nuevo anuncio' : 'Editar';
  await waitFor(() => expect(queryAllButtons(action).length).toBeGreaterThan(0));
  await press(queryAllButtons(action)[0]!);
  await typeInto(title(), 'Primer intento');
  const save = getButton('Guardar');
  await press(save);
  await waitFor(() => expect(writes()).toHaveLength(1));
  release();

  await waitFor(() => getByText('Guardado rechazado'));
  expect(title().value).toBe('Primer intento');
  expect(writes()).toHaveLength(1);
  expect(rows[0]?.title_es).toBe(creating ? undefined : 'Antes');

  await typeInto(title(), 'Título corregido');
  await press(getButton('Guardar'));
  await waitFor(() => getByText('Título corregido'));
  const path = creating ? table + '?select=*' : table + '?id=eq.saved';
  expect(writes().map((r) => [r.method, r.path])).toEqual([[method, path], [method, path]]);
  expect(writes().map((r) => (r.body as { title_es: string }).title_es)).toEqual(['Primer intento', 'Título corregido']);
  for (const { body } of writes()) {
    expect(body).toMatchObject({ is_active: false, notify_on_publish: false });
    if (creating) expect(body).toMatchObject({ city_id: null, notified_at: null });
    else {
      expect(body).not.toHaveProperty('city_id');
      expect(body).not.toHaveProperty('notified_at');
    }
  }
  expect(rows).toHaveLength(1);
  expect(rows[0]?.city_id).toBe(creating ? null : 'city-a');
});
