// TG-174: an edit of an announcement's content never touches its city (its audience).
// The editor has no city field, so the PATCH must not carry `city_id` at all: a null there
// turned a city announcement into a global one, and copying the old city from the form
// would overwrite a change someone else made while the editor was open.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getButton, getByText, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import Announcements from '@/app/announcements/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const PATH = '/rest/v1/home_announcements';
const at = '2026-01-05T12:00:00.000Z';
const label = (key: string) => tr(key, { ns: 'admin' });

let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

const open = () => renderScreen(() => <AdminToastProvider><Announcements /></AdminToastProvider>);

// These fields use a wrapping label rather than a placeholder or aria-label.
function field(text: string) {
  const input = getByText(text).closest('label')?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!input) throw new Error(`Missing field: ${text}`);
  return input;
}

async function clickAction(text: string) {
  await waitFor(() => expect(queryAllButtons(text).length).toBeGreaterThan(0));
  await press(queryAllButtons(text)[0]!);
}

const row = (city: string | null) => ({
  id: 'ad', title_es: 'Antes', body_es: 'Cuerpo', image_url: null, cta_label_es: null, cta_url: null,
  is_active: false, starts_at: null as string | null, ends_at: null as string | null, city_id: city, priority: 0,
  notify_on_publish: false, notified_at: '2026-01-01T10:00:00.000Z', created_at: at, updated_at: at,
});

type Row = ReturnType<typeof row>;

/** One table on the fake server. `patchStatus` answers the PATCHes in order (default 204). */
function serve(initial: Row | null, patchStatus: number[] = []) {
  const state = { row: initial as Row | null };
  backend.onPath(PATH, (req) => {
    if (req.method === 'POST') {
      state.row = { id: 'created', created_at: at, updated_at: at, ...(req.body as object) } as Row;
      return restRowsResponse(req, [state.row]);
    }
    if (req.method === 'PATCH') {
      const status = patchStatus.shift() ?? 204;
      if (status >= 400) return json({ code: 'XX000', message: 'boom', details: null, hint: null }, { status });
      state.row = { ...(state.row as Row), ...(req.body as object) };
      return new Response(null, { status: 204 });
    }
    return restRowsResponse(req, state.row ? [state.row] : []);
  });
  return state;
}

const patches = () => backend.requests.filter((r) => r.method === 'PATCH');
const posts = () => backend.requests.filter((r) => r.method === 'POST');
const noBroadcast = () =>
  expect(backend.requests.filter((r) => r.path.includes('/functions/') || r.path.includes('/rpc/'))).toEqual([]);

describe('editing an announcement keeps its city', () => {
  // City at open → city on the server just before save → expected city afterwards.
  const cases: Array<[string, string | null, string | null]> = [
    ['keeps city A', 'city-a', 'city-a'],
    ['keeps city B set by someone else while the editor was open', 'city-a', 'city-b'],
    ['keeps a city given to a global announcement meanwhile', null, 'city-b'],
    ['leaves a global announcement global', null, null],
  ];

  it.each(cases)('%s', async (_name, cityAtOpen, cityBeforeSave) => {
    const state = serve(row(cityAtOpen));
    await open();
    await clickAction('Editar');
    // Someone else changes the audience while the editor is open.
    state.row = { ...(state.row as Row), city_id: cityBeforeSave };
    await typeInto(field('Título'), 'Después');
    await press(getButton('Guardar'));
    await waitFor(() => getByText('Después'));
    expect(screenText()).toContain('Anuncio actualizado');

    expect(patches()).toHaveLength(1);
    const req = patches()[0]!;
    expect(req.path).toBe(`${PATH}?id=eq.ad`);
    const body = req.body as Record<string, unknown>;
    expect(body).toHaveProperty('title_es', 'Después');
    expect(body).not.toHaveProperty('city_id');
    expect(body).not.toHaveProperty('notified_at');
    expect(state.row?.city_id).toBe(cityBeforeSave);
    expect(state.row?.notified_at).toBe('2026-01-01T10:00:00.000Z');
    expect(posts()).toEqual([]);
    noBroadcast();
  });

  it('keeps the city after a rejected edit and its retry', async () => {
    const state = serve(row('city-a'), [500]);
    await open();
    await clickAction('Editar');
    await typeInto(field('Título'), 'Después');
    await press(getButton('Guardar'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    // The form stays open with what was typed, and nothing changed on the server.
    expect(field('Título').value).toBe('Después');
    expect(state.row?.title_es).toBe('Antes');

    await press(getButton('Guardar'));
    await waitFor(() => getByText('Después'));
    expect(patches()).toHaveLength(2);
    for (const req of patches()) expect(req.body as object).not.toHaveProperty('city_id');
    expect(state.row?.city_id).toBe('city-a');
    noBroadcast();
  });

  it('keeps the schedule in Havana time on an edit', async () => {
    const state = serve({ ...row('city-a'), starts_at: '2026-01-15T14:30:00.000Z', ends_at: '2026-07-15T13:30:00.000Z' });
    await open();
    await clickAction('Editar');
    expect(field('Inicio (hora de Cuba, opcional)').value).toBe('2026-01-15T09:30');
    expect(field('Fin (hora de Cuba, opcional)').value).toBe('2026-07-15T09:30');
    await typeInto(field('Título'), 'Después');
    await press(getButton('Guardar'));
    await waitFor(() => getByText('Después'));
    expect(patches()[0]!.body).toMatchObject({
      starts_at: '2026-01-15T14:30:00.000Z', ends_at: '2026-07-15T13:30:00.000Z',
    });
    expect(state.row?.city_id).toBe('city-a');
  });

  it('still rejects a blank title without writing', async () => {
    serve(row('city-a'));
    await open();
    await clickAction('Editar');
    await typeInto(field('Título'), '   ');
    await press(getButton('Guardar'));
    expect(screenText()).toContain('El título es obligatorio');
    expect(patches()).toEqual([]);
  });

  it('activates with its own write, without touching the city', async () => {
    const state = serve(row('city-a'));
    await open();
    await clickAction(label('announcements.action_activate'));
    await waitFor(() => expect(patches()).toHaveLength(1));
    expect(patches()[0]!.body).toEqual({ is_active: true });
    expect(state.row?.city_id).toBe('city-a');
    noBroadcast();
  });

  it('still creates a new announcement for all cities, not yet notified', async () => {
    serve(null);
    await open();
    await clickAction('Nuevo anuncio');
    await typeInto(field('Título'), 'Nuevo');
    await press(getButton('Guardar'));
    await waitFor(() => getByText('Nuevo'));
    expect(posts()).toHaveLength(1);
    expect(posts()[0]!.body).toMatchObject({ title_es: 'Nuevo', city_id: null, notified_at: null });
    expect(patches()).toEqual([]);
    noBroadcast();
  });
});
