import { act } from 'react';
import { expect, it } from 'vitest';
import { getButton, getByText, press, queryAllButtons, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import Announcements from '@/app/announcements/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const table = '/rest/v1/home_announcements';
const stamp = '2026-01-05T12:00:00.000Z';

function title() {
  const input = getByText('Título').closest('label')?.querySelector('input');
  if (!input) throw new Error('Missing title');
  return input;
}

for (const method of ['POST', 'PATCH']) {
  it.each([true, false])('keeps one pending ' + method + ' and protects its draft (reject=%s)', async reject => {
    const backend = installFakeSupabase();
    const rows: Record<string, unknown>[] = method === 'POST' ? [] : ['A', 'B'].map(id => ({
      id, title_es: 'Fila ' + id, city_id: 'city-' + id, is_active: false,
      notify_on_publish: false, notified_at: null, priority: 0, created_at: stamp, updated_at: stamp,
    }));
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    let fail = reject;
    backend.onPath(table, async req => {
      if (req.method === 'GET') return restRowsResponse(req, rows);
      await pending;
      if (fail) {
        fail = false;
        return json({ message: 'Guardado rechazado', code: 'XX000' }, { status: 400 });
      }
      if (req.method === 'POST') {
        const row = { id: 'new', created_at: stamp, updated_at: stamp, ...(req.body as object) };
        rows.push(row);
        return restRowsResponse(req, [row]);
      }
      Object.assign(rows[0]!, req.body);
      return new Response(null, { status: 204 });
    });
    const writes = () => backend.requests.filter(r => r.method !== 'GET');
    await renderScreen(() => <AdminToastProvider><Announcements /></AdminToastProvider>);
    const action = method === 'POST' ? 'Nuevo anuncio' : 'Editar';
    await waitFor(() => expect(queryAllButtons(action).length).toBeGreaterThan(0));
    await press(queryAllButtons(action)[0]!);
    await typeInto(title(), 'Borrador A');
    const save = getButton('Guardar');
    // Two activations in the same render and a later click before the response.
    await act(async () => { save.click(); save.click(); });
    await waitFor(() => expect(writes().length).toBeGreaterThan(0));
    await press(save);
    try {
      expect(writes()).toHaveLength(1);
      for (const label of ['Guardar', 'Cerrar', 'Cancelar']) {
        const control = getButton(label);
        expect(control.matches(':disabled')).toBe(true);
        await press(control);
      }
      expect(title().matches(':disabled')).toBe(true);
      expect(title().value).toBe('Borrador A');
      expect(queryAllButtons('Nuevo anuncio')).toHaveLength(0);
      expect(queryAllButtons('Editar')).toHaveLength(0);
    } finally {
      release();
    }
    if (reject) {
      await waitFor(() => getByText('Guardado rechazado'));
      expect(writes()).toHaveLength(1);
      expect(title().value).toBe('Borrador A');
      expect(title().matches(':disabled')).toBe(false);
      await typeInto(title(), 'Corregido');
      await press(getButton('Guardar'));
    }
    await waitFor(() => getByText(method === 'POST' ? 'Anuncio creado' : 'Anuncio actualizado'));
    await waitFor(() => expect(queryAllButtons(action).length).toBeGreaterThan(0));
    expect(queryAllButtons('Guardar')).toHaveLength(0);
    expect(writes().map(r => r.method)).toEqual(reject ? [method, method] : [method]);
    expect(rows[0]?.title_es).toBe(reject ? 'Corregido' : 'Borrador A');
    expect(rows).toHaveLength(method === 'POST' ? 1 : 2);
    for (const req of writes()) {
      expect(req.body).toMatchObject({ is_active: false, notify_on_publish: false });
      if (method === 'POST') expect(req.body).toMatchObject({ city_id: null, notified_at: null });
      else {
        expect(req.body).not.toHaveProperty('city_id');
        expect(req.body).not.toHaveProperty('notified_at');
      }
    }
  });
}
