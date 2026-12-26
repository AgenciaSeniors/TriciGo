// Tipos de servicio and Zonas operativas on the shared table and window (TG-15): what is typed is
// checked before it is saved, turning something off asks first, and an answer that fails loses nothing.
import { act, type ComponentType } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { exchangeRateService } from '@tricigo/api';
import { tr } from '@tricigo/screen-test/i18n';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import ServiceTypesPage from '@/app/settings/service-types/page';
import ZonesPage from '@/app/settings/zones/page';

const role = vi.hoisted(() => ({ current: 'super_admin' }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: role.current, loading: false }) }));

const a = (key: string, opts: Record<string, unknown> = {}) => tr(key, { ns: 'admin', ...opts });
const moto = {
  id: 's1', slug: 'moto_standard', name_es: 'Moto', name_en: 'Motorbike', is_active: true, max_passengers: 1,
  base_fare_cup: 500, per_km_rate_cup: 100, per_minute_rate_cup: 0, min_fare_cup: 580,
};
const bicycle = { ...moto, id: 's2', slug: 'bicicleta_envio', name_es: 'Bicicleta', max_passengers: 0 };
const airport = { id: 'z1', name: 'Aeropuerto', type: 'operational', is_active: true, created_at: '2026-01-01', updated_at: '2026-01-01' };

let backend: FakeSupabase;
let writes: FakeRequest[];
/** The row the server says it wrote. RLS answers somebody without permission with none, and no error. */
const saved = () => json([{ id: 'row' }]);
/** What the next write answers. */
let onWrite: () => Response | Promise<Response>;

function table(name: string, rows: unknown[]) {
  backend.onPath(`/rest/v1/${name}`, (req) => {
    if (req.method === 'GET') return restRowsResponse(req, rows);
    writes.push(req);
    return onWrite();
  });
}
const open = (Page: ComponentType) => renderScreen(() => <AdminToastProvider><Page /></AdminToastProvider>);
/** Each row is drawn twice, as a table row and as a phone card: the first button is enough. */
const pressRow = async (name: string) => {
  await waitFor(() => expect(queryAllButtons(name).length).toBeGreaterThan(0));
  await press(queryAllButtons(name)[0]!);
};
const dialog = () => document.querySelector('[role="dialog"]');
/** The rows behind the window have a button with the same name. */
const inDialog = (name: string) => queryAllButtons(name).find((button) => button.closest('[role="dialog"]'))!;

beforeEach(() => {
  role.current = 'super_admin';
  writes = [];
  onWrite = saved;
  exchangeRateService.invalidateCache();
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', emptyRestResponse);
  backend.onPath('/rest/v1/rpc/get_fresh_exchange_rate', () => json(1000));
  table('service_type_configs', [moto, bicycle, { ...moto, id: 's3', slug: 'mensajeria', name_es: 'Mensajería' }]);
  table('zones', [airport]);
});

describe('service types', () => {
  // Number reads the last two as 0 and as 10: what was typed is not what would be charged.
  it.each(['', '-5', '12.5', '1e3', '1e-400', '10.0000000000000001'])('a price typed as «%s» is refused next to its field, and nothing is saved', async (typed) => {
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_base')), typed);
    await press(getButton(a('common.save')));
    expect(writes).toEqual([]);
    const field = getField(a('service_types.col_base'));
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toBe(a('service_types.error_amount'));
    expect(document.activeElement).toBe(field);
  });

  it('a price above what the column holds says its maximum, and the maximum itself is saved', async () => {
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_base')), '2147483648');
    await press(getButton(a('common.save')));
    expect(writes).toEqual([]);
    const field = getField(a('service_types.col_base'));
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent)
      .toBe(a('service_types.error_amount_high', { max: '2,147,483,647 CUP' }));
    await typeInto(field, '2147483647');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ base_fare_cup: 2147483647 });
  });

  it('saves only what changed, once, and says so', async () => {
    let answer!: (res: Response) => void;
    onWrite = () => new Promise((resolve) => { answer = resolve; });
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_min')), '600');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    // While it is on its way nothing can be pressed twice nor closed.
    expect(isDisabled(getButton(a('common.saving')))).toBe(true);
    expect(isDisabled(getButton(a('common.cancel')))).toBe(true);
    answer(saved());
    await waitFor(() => expect(dialog()).toBeNull());
    const { updated_at: _when, ...body } = writes[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ min_fare_cup: 600, min_fare_usd: 0.6 });
    expect(screenText()).toContain(a('common.changes_saved'));
  });

  it('nothing changed: the window closes without writing', async () => {
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await press(getButton(a('common.save')));
    expect(dialog()).toBeNull();
    expect(writes).toEqual([]);
  });

  // A name stored with a space at its end («Moto »): somebody else may be renaming it right now.
  it('a stored name with a space at its end is not sent along with a new price', async () => {
    table('service_type_configs', [{ ...moto, name_es: 'Moto ' }]);
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_min')), '600');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    const { updated_at: _when, ...body } = writes[0]!.body as Record<string, unknown>;
    expect(body).toEqual({ min_fare_cup: 600, min_fare_usd: 0.6 });
  });

  it('taking that space out is a change, and it is saved', async () => {
    table('service_type_configs', [{ ...moto, name_es: 'Moto ' }]);
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_name')), 'Moto');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ name_es: 'Moto' });
  });

  it('a refusal of the server stays in the window with what was typed', async () => {
    onWrite = () => json({ message: 'La base no respondió.' }, { status: 500 });
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_name')), 'Moto rápida');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(dialog()!.querySelector('[role="alert"]')).not.toBeNull());
    expect((getField(a('service_types.col_name')) as HTMLInputElement).value).toBe('Moto rápida');
    expect(isDisabled(getButton(a('common.save')))).toBe(false);
  });

  it('an answer that wrote no row is not announced as saved, neither a price nor the status', async () => {
    onWrite = () => json([]);
    await open(ServiceTypesPage);
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_min')), '600');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(dialog()!.querySelector('[role="alert"]')!.textContent).toBe(a('ops_errors.NOTHING_WRITTEN')));
    expect(screenText()).not.toContain(a('common.changes_saved'));
    await press(getButton(a('common.cancel')));

    await pressRow('Desactivar Moto');
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(writes).toHaveLength(2));
    await waitFor(() => expect(screenText()).toContain(a('ops_errors.NOTHING_WRITTEN')));
    expect(queryAllButtons('Activar Moto')).toEqual([]);
  });

  it('the bicycle offers no price: the server copies them from the moto', async () => {
    await open(ServiceTypesPage);
    await pressRow('Editar Bicicleta');
    expect(dialog()!.textContent).toContain(a('pricing.follows_moto'));
    expect(dialog()!.querySelectorAll('input')).toHaveLength(2);
  });

  it('turning one off asks first, and a failure keeps the question to try again', async () => {
    onWrite = () => json({ message: 'La base no respondió.' }, { status: 500 });
    await open(ServiceTypesPage);
    await pressRow('Desactivar Moto');
    expect(dialog()!.textContent).toContain(a('service_types.deactivate_confirm'));
    await press(getButton(a('common.cancel')));
    expect(writes).toEqual([]);

    await pressRow('Desactivar Moto');
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(dialog()).not.toBeNull();
    onWrite = saved;
    table('service_type_configs', [{ ...moto, is_active: false }, bicycle]); // what is read after it
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(dialog()).toBeNull());
    expect(writes[1]!.body).toMatchObject({ is_active: false });
    expect(queryAllButtons('Activar Moto').length).toBeGreaterThan(0);
    expect(queryAllButtons('Desactivar Moto')).toEqual([]);
  });

  // The table stays live while it is read again after a save. The price of the bicycle follows the one of the
  // motorbike in the server, so only a read brings it (Codex on #2123, fourth round).
  it('turned off while a saved price is read again: it stays off, and the price that follows it arrives', async () => {
    const follower = { ...bicycle, base_fare_cup: 444 };
    table('service_type_configs', [moto, follower]);
    await open(ServiceTypesPage);
    await waitFor(() => expect(screenText()).toContain('444'));
    await pressRow('Editar Moto');
    await typeInto(getField(a('service_types.col_base')), '1000');
    const reads: Array<(rows: object[]) => Promise<void>> = [];
    backend.onPath('/rest/v1/service_type_configs', (asked) => (asked.method !== 'GET' ? saved() : new Promise<Response>((resolve) => {
      reads.push((rows) => act(async () => { resolve(restRowsResponse(asked, rows)); await new Promise((r) => setTimeout(r, 20)); }));
    })));
    await press(getButton(a('common.save')));
    await waitFor(() => expect(reads).toHaveLength(1));
    await pressRow('Desactivar Moto');
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(queryAllButtons('Activar Moto').length).toBeGreaterThan(0));
    await waitFor(() => expect(reads).toHaveLength(2));
    const now = { ...moto, base_fare_cup: 1000 };
    await reads[1]!([{ ...now, is_active: false }, { ...bicycle, base_fare_cup: 800 }]);
    await reads[0]!([now, { ...bicycle, base_fare_cup: 800 }]);
    expect(queryAllButtons('Desactivar Moto')).toEqual([]);
    expect(screenText()).toContain('800');
    expect(screenText()).not.toContain('444');
  });

  it('an admin who is not a super admin sees the prices and no button that would do nothing', async () => {
    role.current = 'admin';
    await open(ServiceTypesPage);
    await waitFor(() => expect(screenText()).toContain('Moto'));
    expect(screenText()).toContain(a('settings.super_admin_only'));
    expect(queryAllButtons(/Editar|Activar|Desactivar/i)).toEqual([]);
    expect(screenText()).not.toContain('Mensajería');
  });

  it('a list that could not be read says so and is read again', async () => {
    let fail = true;
    backend.onPath('/rest/v1/service_type_configs', (req) => (fail ? json({ message: 'La base no respondió.' }, { status: 500 }) : restRowsResponse(req, [moto])));
    await open(ServiceTypesPage);
    await waitFor(() => expect(screenText()).toContain('No pudimos cargar los datos'));
    expect(screenText()).not.toContain(a('service_types.no_service_types'));
    fail = false;
    await press(getButton(a('common.retry')));
    await waitFor(() => expect(screenText()).toContain('moto_standard'));
  });
});

describe('zones', () => {
  it('asks before turning one off, and says what stops', async () => {
    await open(ZonesPage);
    await pressRow('Desactivar Aeropuerto');
    expect(dialog()!.textContent).toContain(a('zones.deactivate_confirm'));
    expect(writes).toEqual([]);
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ is_active: false });
    await waitFor(() => expect(dialog()).toBeNull());
  });

  it('shows the reason of the server, not a generic one', async () => {
    const reason = 'Solo un super admin puede cambiar o borrar una zona con tarifa mínima.';
    onWrite = () => json({ code: 'P0001', message: reason, details: 'zone_super_admin_only' }, { status: 400 });
    await open(ZonesPage);
    await pressRow('Desactivar Aeropuerto');
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(screenText()).toContain(reason));
  });

  it('a stored name with a space at its end is not sent when nobody touched it', async () => {
    table('zones', [{ ...airport, name: 'Aeropuerto ' }]);
    await open(ZonesPage);
    await pressRow('Editar Aeropuerto');
    await press(getButton(a('common.save')));
    expect(dialog()).toBeNull();
    expect(writes).toEqual([]);

    // Taking the space out is a change.
    await pressRow('Editar Aeropuerto');
    await typeInto(getField(a('zones.col_name')), 'Aeropuerto');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ name: 'Aeropuerto' });
  });

  it('an answer that wrote no row keeps the zone as it was', async () => {
    onWrite = () => json([]);
    await open(ZonesPage);
    await pressRow('Desactivar Aeropuerto');
    await press(inDialog(a('common.deactivate')));
    await waitFor(() => expect(screenText()).toContain(a('ops_errors.NOTHING_WRITTEN')));
    expect(queryAllButtons('Activar Aeropuerto')).toEqual([]);
  });

  it('refuses an empty name and saves a new one without the spaces around it', async () => {
    await open(ZonesPage);
    await pressRow('Editar Aeropuerto');
    await typeInto(getField(a('zones.col_name')), '   ');
    await press(getButton(a('common.save')));
    expect(dialog()!.textContent).toContain(a('zones.error_name'));
    expect(writes).toEqual([]);
    await typeInto(getField(a('zones.col_name')), '  Aeropuerto José Martí ');
    await press(getButton(a('common.save')));
    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]!.body).toMatchObject({ name: 'Aeropuerto José Martí' });
  });
});

it.each([['service types', ServiceTypesPage], ['zones', ZonesPage]] as const)('the way back has a name in the language of the panel (%s)', async (_name, Page) => {
  await open(Page);
  const back = document.querySelector('a[href="/settings"]')!;
  expect(back.getAttribute('aria-label')).toBeNull();
  expect(back.textContent).toBe('Volver a configuración');
});
