// TG-142 D14 (Eduardo, 2026-12-20): the button of an announcement goes to one of the eight places
// the apps can open, or there is no button. A destination saved before (an outside link, a route
// that is not on the list) stays as it is while somebody edits another field.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getButton, getByText, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { ANNOUNCEMENT_CTA_TARGETS } from '@tricigo/utils';
import Announcements from '@/app/announcements/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const PATH = '/rest/v1/home_announcements';
const at = '2026-01-05T12:00:00.000Z';
const text = (key: string, options: Record<string, unknown> = {}) => tr(`announcements.${key}`, { ns: 'admin', ...options });

const row = (cta_url: string | null, cta_label_es: string | null = 'Ver más') => ({
  id: 'ad', title_es: 'Antes', body_es: 'Cuerpo', image_url: null, cta_label_es, cta_url,
  is_active: false, starts_at: null, ends_at: null, city_id: null, priority: 0,
  notify_on_publish: false, notified_at: null, created_at: at, updated_at: at,
});

let backend: FakeSupabase;
let state: ReturnType<typeof row> | null;

beforeEach(() => {
  state = null;
  backend = installFakeSupabase();
  backend.onPath(PATH, (req) => {
    if (req.method === 'POST') {
      state = { ...row(null), id: 'created', ...(req.body as object) };
      return restRowsResponse(req, [state]);
    }
    if (req.method === 'PATCH') {
      state = { ...state!, ...(req.body as object) };
      return new Response(null, { status: 204 });
    }
    return restRowsResponse(req, state ? [state] : []);
  });
});

const open = () => renderScreen(() => <AdminToastProvider><Announcements /></AdminToastProvider>);
const field = <T extends HTMLElement>(label: string, selector: string) => {
  const found = getByText(label).closest('label')?.querySelector<T>(selector);
  if (!found) throw new Error(`Missing field: ${label}`);
  return found;
};
const destination = () => field<HTMLSelectElement>('Destino del botón', 'select');
const options = () => Array.from(destination().options).map((o) => [o.value, o.textContent]);
const writes = () => backend.requests.filter((r) => r.method !== 'GET');

async function startNew() {
  await open();
  await waitFor(() => expect(queryAllButtons('Nuevo anuncio').length).toBeGreaterThan(0));
  await press(queryAllButtons('Nuevo anuncio')[0]!);
}

async function edit() {
  await open();
  await waitFor(() => expect(queryAllButtons('Editar').length).toBeGreaterThan(0));
  await press(queryAllButtons('Editar')[0]!);
}

const save = () => press(getButton('Guardar'));

describe('where the button of an announcement goes', () => {
  const PLACES = ANNOUNCEMENT_CTA_TARGETS.map((t) => [t.value, t.labelEs]);

  it('offers «Sin botón» and the eight places, with nothing to type', async () => {
    await startNew();
    expect(PLACES).toHaveLength(8);
    expect(options()).toEqual([['', text('cta_none')], ...PLACES]);
    expect(destination().value).toBe('');
    expect(getByText('Destino del botón').closest('label')!.querySelector('input')).toBeNull();
  });

  it('saves no button unless one is chosen', async () => {
    await startNew();
    await typeInto(field<HTMLInputElement>('Título', 'input'), 'Aviso');
    await save();
    await waitFor(() => expect(screenText()).toContain('Anuncio creado'));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.body).toMatchObject({ title_es: 'Aviso', cta_url: null });
  });

  it('saves the chosen place, and the list names it', async () => {
    await startNew();
    await typeInto(field<HTMLInputElement>('Título', 'input'), 'Regalos');
    await selectOption(destination(), '/(tabs)/wallet');
    await save();
    await waitFor(() => expect(screenText()).toContain('Anuncio creado'));
    expect(writes()[0]!.body).toMatchObject({ cta_url: '/(tabs)/wallet' });
    expect(screenText()).toContain('Billetera (TriciCoin)');
    expect(screenText()).not.toContain('/(tabs)/wallet');
  });

  it.each([
    ['an outside link', 'https://example.com/promo?x=1', false],
    ['a place of the app that is not on the list', '/promo/VERANO', false],
    ['a route the apps cannot open', '/no-existe', true],
    ['a link with a space somebody pasted', ' https://example.com ', false],
  ])('keeps %s while another field is edited', async (_name, old, broken) => {
    state = row(old);
    await edit();
    expect(destination().value).toBe(old);
    expect(options().at(-1)).toEqual([old, text('cta_current', { url: old })]);
    expect(screenText().includes(text('cta_url_invalid'))).toBe(broken);
    await typeInto(field<HTMLInputElement>('Título', 'input'), 'Después');
    await save();
    await waitFor(() => expect(screenText()).toContain('Anuncio actualizado'));
    expect(writes()).toHaveLength(1);
    expect(writes()[0]!.body).toMatchObject({ title_es: 'Después' });
    expect(writes()[0]!.body).not.toHaveProperty('cta_url');
    expect(writes()[0]!.body).not.toHaveProperty('cta_label_es');
    expect(state!.cta_url).toBe(old);
  });

  it('an old destination can be left for a place, brought back, or removed', async () => {
    state = row('https://example.com');
    await edit();
    await selectOption(destination(), '/support');
    await selectOption(destination(), 'https://example.com');
    await selectOption(destination(), '');
    await save();
    await waitFor(() => expect(screenText()).toContain('Anuncio actualizado'));
    expect(writes()[0]!.body).toMatchObject({ cta_url: null });
    expect(state!.cta_url).toBeNull();
    // Gone for good: the next edit offers only the places.
    await press(queryAllButtons('Editar')[0]!);
    expect(options()).toEqual([['', text('cta_none')], ...PLACES]);
  });

  it('a new announcement never offers the destination of the one edited before', async () => {
    state = row('https://example.com');
    await edit();
    await press(getButton('Cancelar'));
    await press(queryAllButtons('Nuevo anuncio')[0]!);
    expect(options()).toEqual([['', text('cta_none')], ...PLACES]);
  });

  it('changes the label alone without rewriting the destination', async () => {
    state = row('/support', 'Ver más');
    await edit();
    expect(options()).toEqual([['', text('cta_none')], ...PLACES]);
    await typeInto(field<HTMLInputElement>('Etiqueta del botón', 'input'), 'Escríbenos');
    await save();
    await waitFor(() => expect(screenText()).toContain('Anuncio actualizado'));
    expect(writes()[0]!.body).toMatchObject({ cta_label_es: 'Escríbenos' });
    expect(writes()[0]!.body).not.toHaveProperty('cta_url');
  });
});
