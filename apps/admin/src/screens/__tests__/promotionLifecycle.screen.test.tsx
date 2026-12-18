// TG-15 section 9. Real panel controls and API services, synthetic identity and HTTP only.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, selectOption, typeInto,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, restRowsResponse, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import Promotions from '@/app/promotions/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';

const panel = vi.hoisted(() => ({ role: 'marketing' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));

const path = '/rest/v1/promotions';
const at = '2026-01-05T12:00:00Z';
const promo = {
  id: 'promo', code: 'DEMO', type: 'percentage_discount', discount_percent: 10, discount_fixed_cup: null,
  max_uses: null, current_uses: 0, is_active: false, revision: 7, created_at: at, valid_from: at, valid_until: null,
  body_es: null, title_es: null, image_url: null, notify_on_publish: false, notified_at: null,
  is_public: true, first_ride_only: false, grant_only: false,
};
const label = (key: string) => tr(`promotions.${key}`, { ns: 'admin' });
const activate = () => clickAction(label('action_activate'));
const pause = () => clickAction(label('action_deactivate'));
const save = () => press(getButton('Guardar'));
let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  await backend.signIn({ id: 'staff' });
});

afterEach(() => {
  // Include unexpected table calls, broadcasts and notification audience requests.
  for (const req of backend.requests) {
    expect([path, '/auth/v1/user']).toContain(req.path.split('?')[0]);
  }
});

async function open(role: PanelRole = 'marketing') {
  panel.role = role;
  await renderScreen(() => <AdminToastProvider><Promotions /></AdminToastProvider>);
}

// The empty state and header repeat the create action, and cards repeat table actions.
async function clickAction(text: string) {
  await press(queryAllButtons(text)[0]!);
}

function writes() {
  return backend.requests.filter(r => r.method !== 'GET' && r.method !== 'HEAD')
    .map(r => [r.method, r.path, r.body]);
}

function serveRows(...rows: object[]) {
  backend.onPath(path, req => restRowsResponse(req, rows));
}

// Several form labels currently come from Spanish defaults on the page.
function input(text: string) {
  return getByText(text).closest('label')!.querySelector('input')!;
}

async function startDraft() {
  await open();
  await clickAction('Nueva promoción');
  await typeInto(getField('BIENVENIDA20'), '  demo  ');
}

describe('creating promotions', () => {
  beforeEach(() => {
    backend.onPath(path, req => {
      if (req.method !== 'POST') return json([]);
      const saved = { ...promo, ...req.body as object };
      serveRows(saved);
      return restRowsResponse(req, [saved]);
    });
  });

  it.each([
    ['percentage_discount', 25, null],
    ['fixed_discount', null, 500],
    ['bonus_credit', 12, null],
  ] as const)('marketing creates a capped %s with the intended discount and author', async (type, percent, fixed) => {
    await startDraft();
    const select = getByText('Tipo').closest('label')!.querySelector('select')!;
    await selectOption(select, type);
    await typeInto(input(type === 'fixed_discount' ? 'Monto (CUP)' : 'Descuento (%)'), String(percent ?? fixed));
    await typeInto(getField('∞'), '8');
    await press(input('El código se puede canjear'));
    await save();
    expect(screenText()).toContain('Promoción creada');
    expect(screenText()).toContain('DEMO');
    expect(queryAllButtons(label('action_deactivate')).length).toBeGreaterThan(0);
    expect(writes()).toEqual([['POST', `${path}?select=*`, {
      code: 'DEMO', type, discount_percent: percent, discount_fixed_cup: fixed,
      max_uses: 8, is_active: true, is_public: true, first_ride_only: false,
      notify_on_publish: false, notified_at: null, created_by: 'staff',
      title_es: null, body_es: null, image_url: null, valid_from: expect.any(String), valid_until: null,
    }]]);
  });

  it('rejects a blank code, excessive percentage and zero uses before writing', async () => {
    await startDraft();
    await typeInto(getField('BIENVENIDA20'), '   ');
    await save();
    expect(screenText()).toContain('El código es obligatorio');
    await typeInto(getField('BIENVENIDA20'), 'DEMO');
    await typeInto(input('Descuento (%)'), '101');
    await save();
    expect(screenText()).toContain('El descuento debe estar entre 1 % y 100 %');
    await typeInto(input('Descuento (%)'), '10');
    await typeInto(getField('∞'), '0');
    await save();
    expect(screenText()).toContain('Los usos máximos deben ser 1 o más');
    expect(writes()).toEqual([]);
  });

  it('keeps the discount after a duplicate and creates a paused draft with a corrected code', async () => {
    backend.onPath(path, req => {
      if (req.method !== 'POST') return json([]);
      if ((req.body as { code: string }).code === 'DEMO') {
        return json({ code: '23505', message: 'Code taken' }, { status: 409 });
      }
      const saved = { ...promo, ...req.body as object };
      serveRows(saved);
      return restRowsResponse(req, [saved]);
    });
    await startDraft();
    await typeInto(input('Descuento (%)'), '17');
    await save();
    expect(screenText()).toContain('Ya existe una promoción con ese código');
    expect(input('Descuento (%)').value).toBe('17');
    await typeInto(getField('BIENVENIDA20'), 'nuevo');
    await save();
    expect(screenText()).toContain('NUEVO');
    expect(writes()).toEqual(['DEMO', 'NUEVO'].map(code => [
      'POST', `${path}?select=*`, expect.objectContaining({ code, discount_percent: 17, max_uses: null, is_active: false }),
    ]));
  });

  it('warns when the server leaves a requested active promotion paused', async () => {
    backend.onPath(path, req => {
      if (req.method !== 'POST') return json([]);
      serveRows(promo);
      return restRowsResponse(req, [promo]);
    });
    await startDraft();
    await press(input('El código se puede canjear'));
    await save();
    expect(screenText()).toContain(label('toast_saved_inactive'));
    expect(screenText()).not.toContain('Promoción creada');
    expect(queryAllButtons(label('action_activate')).length).toBeGreaterThan(0);
    expect(writes()).toEqual([['POST', `${path}?select=*`, expect.objectContaining({ is_active: true })]]);
  });
});

describe('promotion row actions', () => {
  const activation = ['PATCH', `${path}?id=eq.promo&revision=eq.7&is_active=eq.false&select=id`, { is_active: true }];
  const deactivation = ['PATCH', `${path}?id=eq.promo&is_active=eq.true&select=id`, { is_active: false }];

  it.each(['marketing', 'admin', 'super_admin'] as const)(
    '%s activates the displayed revision and pauses only the active promotion', async role => {
      let active = false;
      backend.onPath(path, req => {
        if (req.method !== 'PATCH') return restRowsResponse(req, [{ ...promo, is_active: active }]);
        active = (req.body as { is_active: boolean }).is_active;
        return json([{ id: promo.id }]);
      });
      await open(role);
      await activate();
      expect(screenText()).toContain('Promoción activada');
      expect(queryAllButtons(label('action_activate'))).toHaveLength(0);
      await pause();
      expect(screenText()).toContain('Promoción desactivada');
      expect(queryAllButtons(label('action_activate')).length).toBeGreaterThan(0);
      expect(writes()).toEqual([activation, deactivation]);
    },
  );

  it('refreshes a changed promotion without activating the new revision automatically', async () => {
    backend.onPath(path, req => {
      if (req.method !== 'PATCH') return json([promo]);
      serveRows({ ...promo, code: 'NUEVO', revision: 8 });
      return json([]);
    });
    await open();
    await activate();
    expect(screenText()).toContain(label('changed_since_loaded'));
    expect(screenText()).toContain('NUEVO');
    expect(screenText()).not.toContain('Promoción activada');
    expect(writes()).toEqual([activation]);
  });

  it('refreshes after a concurrent pause without claiming to have paused it', async () => {
    backend.onPath(path, req => {
      if (req.method !== 'PATCH') return json([{ ...promo, is_active: true }]);
      serveRows(promo);
      return json([]);
    });
    await open();
    await pause();
    expect(screenText()).not.toContain('Promoción desactivada');
    expect(queryAllButtons(label('action_activate')).length).toBeGreaterThan(0);
    expect(writes()).toEqual([deactivation]);
  });

  it.each([
    ['marketing', 'P0001', 'Solo se puede borrar una promoción pausada que nadie usó.'],
    ['admin', '23503', label('delete_in_use')],
  ] as const)('%s sees the deletion refusal for a used promotion (%s)', async (role, code, message) => {
    backend.onPath(path, req => {
      if (req.method !== 'DELETE') return restRowsResponse(req, [{ ...promo, current_uses: 1 }]);
      const error = code === 'P0001'
        ? { code, details: 'promo_delete_blocked', message }
        : { code, message: 'Reference still present' };
      return json(error, { status: code === 'P0001' ? 400 : 409 });
    });
    await open(role);
    await clickAction('Eliminar');
    await press(getButton('Cancelar'));
    expect(writes()).toEqual([]);
    await clickAction('Eliminar');
    expect(writes()).toEqual([]);
    await press(getButton('Confirmar'));
    expect(screenText()).toContain(message);
    expect(screenText()).not.toContain('Promoción eliminada');
    expect(screenText()).toContain('DEMO');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(writes()).toEqual([['DELETE', `${path}?id=eq.promo`, null]]);
  });
});
