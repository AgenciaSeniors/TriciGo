// TG-15 section 9. Exercise the editors and services without contacting a real backend.
import type { ComponentType } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getButton, getByText, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { ANNOUNCEMENT_CTA_TARGETS } from '@tricigo/utils';
import Announcements from '@/app/announcements/page';
import Blog from '@/app/blog/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const label = (key: string) => tr(key, { ns: 'admin' });
const at = '2026-01-05T12:00:00.000Z';
let backend: FakeSupabase;

beforeEach(() => {
  backend = installFakeSupabase();
});

const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);

// These fields use a wrapping label rather than a placeholder or aria-label.
function field(text: string) {
  const input = getByText(text).closest('label')?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  if (!input) throw new Error(`Missing field: ${text}`);
  return input;
}

// The empty state and header repeat the create action. Table and card actions repeat too.
async function clickAction(text: string) {
  await waitFor(() => expect(queryAllButtons(text).length).toBeGreaterThan(0));
  await press(queryAllButtons(text)[0]!);
}

// Return the saved row on the next load. Check the actual request independently,
// including any unexpected RPCs, duplicate writes or attempts to notify readers.
function table(path: string, initial?: object) {
  let row = initial;
  backend.onPath(path, req => {
    if (req.method === 'POST') {
      row = { id: 'created', created_at: at, ...req.body as object };
      return restRowsResponse(req, [row]);
    }
    if (req.method === 'PATCH') {
      row = { ...row, ...req.body as object };
      return new Response(null, { status: 204 });
    }
    return restRowsResponse(req, row ? [row] : []);
  });
}

function writes() {
  return backend.requests.filter(req => req.method !== 'GET' && req.method !== 'HEAD')
    .map(req => [req.method, req.path, req.body]);
}

describe('/announcements', () => {
  // Most editor labels here use Spanish defaults defined on the page.
  const path = '/rest/v1/home_announcements';
  const card = {
    title_es: 'Jornada de prueba', body_es: 'Detalles del evento', priority: 3,
    image_url: null, cta_label_es: 'Leer', cta_url: '/profile/blog', notify_on_publish: false,
    starts_at: '2026-01-15T14:30:00.000Z', ends_at: '2026-07-15T13:30:00.000Z',
    is_active: false, city_id: null,
  };
  const existing = { ...card, id: 'card', created_at: at, notified_at: null };

  // The destination is a list (TG-142, D14), so it is not one of the text fields.
  function destination() {
    const select = getByText('Destino del botón').closest('label')?.querySelector('select');
    if (!select) throw new Error('Missing list: Destino del botón');
    return select;
  }

  it('rejects whitespace titles before writing and offers no destination outside the list', async () => {
    table(path);
    await open(Announcements);
    await clickAction('Nuevo anuncio');
    // An unknown destination cannot be typed any more: a new card has these nine choices.
    expect(Array.from(destination().options, option => option.value))
      .toEqual(['', ...ANNOUNCEMENT_CTA_TARGETS.map(target => target.value)]);
    await selectOption(destination(), card.cta_url);
    await typeInto(field('Título'), '   ');
    await press(getButton('Guardar'));
    expect(screenText()).toContain('El título es obligatorio');
    // The rest of the draft is still there to correct.
    expect(destination().value).toBe(card.cta_url);
    expect(writes()).toEqual([]);
  });

  it('creates an inactive card with a working destination and Havana winter and summer hours', async () => {
    table(path);
    await open(Announcements);
    await clickAction('Nuevo anuncio');
    await typeInto(field('Título'), `  ${card.title_es}  `);
    await typeInto(field('Cuerpo'), card.body_es);
    await typeInto(field('Etiqueta del botón'), card.cta_label_es);
    await selectOption(destination(), card.cta_url);
    await typeInto(field('Prioridad (mayor = primero)'), '3');
    await typeInto(field('Inicio (hora de Cuba, opcional)'), '2026-01-15T09:30');
    await typeInto(field('Fin (hora de Cuba, opcional)'), '2026-07-15T09:30');
    await press(getButton('Guardar'));
    await waitFor(() => getByText(card.title_es));
    expect(screenText()).toContain('Anuncio creado');
    expect(queryAllButtons('Guardar')).toHaveLength(0);
    expect(writes()).toEqual([['POST', `${path}?select=*`, { ...card, notified_at: null }]]);
  });

  it('edits a global card without shifting the schedule, touching its button or resetting its notification history', async () => {
    table(path, { ...existing, is_active: true, notified_at: at });
    await open(Announcements);
    await clickAction('Editar');
    expect(field('Inicio (hora de Cuba, opcional)').value).toBe('2026-01-15T09:30');
    expect(field('Fin (hora de Cuba, opcional)').value).toBe('2026-07-15T09:30');
    expect(destination().value).toBe(card.cta_url);
    await typeInto(field('Título'), 'Evento actualizado');
    await typeInto(field('Cuerpo'), '   ');
    await press(getButton('Guardar'));
    await waitFor(() => getByText('Evento actualizado'));
    expect(screenText()).toContain('Anuncio actualizado');
    const { city_id: city, cta_label_es, cta_url, ...content } = card;
    expect(writes()).toEqual([['PATCH', `${path}?id=eq.card`, expect.objectContaining({
      ...content, is_active: true, title_es: 'Evento actualizado', body_es: null,
    })]]);
    // What this edit did not change is not sent, so the row keeps what it has. For the button that
    // is the same whether its destination is on the list or older (D14).
    const patch = backend.requests.find(req => req.method === 'PATCH')!.body as object;
    for (const untouched of ['notified_at', 'cta_label_es', 'cta_url']) expect(patch).not.toHaveProperty(untouched);
    expect({ ...existing, ...patch }).toMatchObject({ city_id: city, cta_label_es, cta_url });
  });

  it('sends the button of an edited card once the person changes it', async () => {
    table(path, existing);
    await open(Announcements);
    await clickAction('Editar');
    await typeInto(field('Etiqueta del botón'), 'Invitar');
    await selectOption(destination(), '/profile/referral');
    await press(getButton('Guardar'));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([['PATCH', `${path}?id=eq.card`, expect.objectContaining({
      title_es: card.title_es, cta_label_es: 'Invitar', cta_url: '/profile/referral',
    })]]);
  });

  it('activates and deactivates only the selected card without sending a notice', async () => {
    table(path, { ...existing, starts_at: null, ends_at: null });
    await open(Announcements);
    await clickAction(label('announcements.action_activate'));
    await waitFor(() => getByText('Activo'));
    await clickAction(label('announcements.action_deactivate'));
    await waitFor(() => getByText('Inactivo'));
    expect(queryAllButtons('Notificar ahora')).toHaveLength(0);
    expect(writes()).toEqual([
      ['PATCH', `${path}?id=eq.card`, { is_active: true }],
      ['PATCH', `${path}?id=eq.card`, { is_active: false }],
    ]);
  });
});

describe('/blog', () => {
  const path = '/rest/v1/blog_posts';
  const copy = {
    slug: 'guia-local', title_es: 'Guía local', title_en: 'Local guide',
    excerpt_es: 'Resumen de prueba', excerpt_en: 'Test summary',
    body_es: 'Recorrido de prueba', body_en: 'Sample tour',
  };
  const draft = {
    ...copy, cover_image_url: null, notify_on_publish: false, is_published: false,
    published_at: null, notified_at: null, author_id: null,
  };
  const existing = { ...draft, id: 'post', created_at: at, author_id: 'author' };

  it.each([
    ['spanish', 'Guía local', 'Local guide', 'Guía local'],
    ['english', '  \t ', 'English article', 'English article'],
    ['untitled', '   ', '\t ', null],
    ['empty', '', 'Shuttle times', 'Shuttle times'],
    ['padded', '  Guía  local  ', 'Local guide', 'Guía  local'],
  ] as const)('labels the %s draft in the table, tooltip and mobile card without writing', async (slug, title_es, title_en, title) => {
    const expected = title ?? label('blog.no_title');
    table(path, { ...existing, slug, title_es, title_en });
    const { container } = await open(Blog);
    await waitFor(() => expect(container.querySelector('tbody td')?.textContent).toContain(slug));
    const cell = container.querySelector<HTMLTableCellElement>('tbody td')!;
    const card = Array.from(container.querySelectorAll('li')).find(item => item.textContent?.includes(slug));
    expect(card).toBeDefined();
    expect.soft(cell.textContent).toBe(expected + slug);
    expect.soft(cell.title).toBe(expected + ' · ' + slug);
    expect.soft(card!.textContent).toContain(expected + slug);
    expect(writes()).toEqual([]);
  });

  it('creates a bilingual draft with no publication or notification timestamp', async () => {
    table(path);
    await open(Blog);
    await clickAction(label('blog.new_post'));
    for (const [name, value] of Object.entries(copy)) {
      await typeInto(field(label(`blog.field_${name}`)), value);
    }
    await press(getButton(label('blog.save')));
    await waitFor(() => getByText(copy.title_es));
    expect(screenText()).toContain(label('blog.toast_created'));
    expect(screenText()).toContain(label('blog.status_draft'));
    expect(writes()).toEqual([['POST', `${path}?select=*`, draft]]);
  });

  it('edits a published post without overwriting authorship, publication or notification metadata', async () => {
    table(path, { ...existing, is_published: true, published_at: at, notified_at: at, notify_on_publish: true });
    await open(Blog);
    await clickAction(label('blog.action_edit'));
    expect(field(label('blog.field_body_en')).value).toBe(copy.body_en);
    await typeInto(field(label('blog.field_title_es')), 'Guía actualizada');
    await typeInto(field(label('blog.field_cover')), 'https://example.com/cover.jpg');
    await press(getButton(label('blog.save')));
    await waitFor(() => getByText('Guía actualizada'));
    expect(screenText()).toContain(label('blog.status_published'));
    expect(writes()).toEqual([['PATCH', `${path}?id=eq.post`, {
      ...copy, title_es: 'Guía actualizada', cover_image_url: 'https://example.com/cover.jpg',
      notify_on_publish: true, updated_at: expect.any(String),
    }]]);
  });

  it('keeps a rejected edit open and saves the corrected slug without losing the new title', async () => {
    backend.onPath(path, req => {
      if (req.method === 'GET') return restRowsResponse(req, [existing]);
      table(path, existing);
      return json({ message: 'Slug ocupado' }, { status: 409 });
    });
    await open(Blog);
    await clickAction(label('blog.action_edit'));
    await typeInto(field(label('blog.field_title_es')), 'Guía de verano');
    await typeInto(field(label('blog.field_slug')), 'ocupado');
    await press(getButton(label('blog.save')));
    expect(screenText()).toContain('Slug ocupado');
    expect(screenText()).not.toContain(label('blog.toast_updated'));
    expect(field(label('blog.field_title_es')).value).toBe('Guía de verano');
    await typeInto(field(label('blog.field_slug')), 'verano');
    await press(getButton(label('blog.save')));
    await waitFor(() => getByText('Guía de verano'));
    expect(screenText()).toContain(label('blog.toast_updated'));
    expect(writes()).toEqual(['ocupado', 'verano'].map(slug => [
      'PATCH', `${path}?id=eq.post`, expect.objectContaining({ slug, title_es: 'Guía de verano' }),
    ]));
  });

  it('returns a published post to draft and clears the publication timestamp', async () => {
    const timestamp = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    table(path, existing);
    await open(Blog);
    await clickAction(label('blog.action_publish'));
    await waitFor(() => getByText(label('blog.status_published')));
    await clickAction(label('blog.action_unpublish'));
    await waitFor(() => getByText(label('blog.status_draft')));
    expect(queryAllButtons('Notificar ahora')).toHaveLength(0);
    expect(writes()).toEqual([
      ['PATCH', `${path}?id=eq.post`, { is_published: true, published_at: timestamp, updated_at: timestamp }],
      ['PATCH', `${path}?id=eq.post`, { is_published: false, published_at: null, updated_at: timestamp }],
    ]);
  });
});
