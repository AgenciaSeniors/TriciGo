// TG-15 section 4. Synthetic signups only. Exercise the log form without contacting a driver.
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getButton, getField, isDisabled, press, queryAllButtons, renderScreen, screenText,
  selectOption, typeInto, waitFor,
} from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { PanelRole } from '@tricigo/utils/adminPanelAccess';
import { REQUIRED_DRIVER_DOCS, driverDocLabel } from '@tricigo/utils';
import IncompleteDrivers from '@/app/incomplete-drivers/page';
import { AdminToastProvider } from '@/components/ui/AdminToast';
import { deferred } from './pagingFixture';

const panel = vi.hoisted(() => ({ role: 'operator' as PanelRole }));
vi.mock('@/lib/panelRole', () => ({ usePanelRole: () => ({ role: panel.role, loading: false }) }));
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children?: ReactNode }) => <a href={href}>{children}</a>,
}));

const list = '/rest/v1/rpc/admin_incomplete_driver_signups';
const log = '/rest/v1/rpc/ops_log_driver_outreach';
const label = (key: string, options = {}) => tr(`incomplete_drivers.${key}`, { ns: 'admin', ...options });
const tab = (key: string, count: number) => getButton(label(`tab_${key}`) + count);
const note = () => getField(label('placeholder_note'));
const channel = () => document.querySelector<HTMLSelectElement>('[role="dialog"] select')!;
const at = '2026-01-05T12:00:00Z';
let backend: FakeSupabase;

function signup(id: string, name: string) {
  return {
    driver_profile_id: `profile-${id}`, user_id: `user-${id}`, full_name: name, phone: null,
    signed_up_at: at, last_sign_in_at: null, has_push: false,
    docs_uploaded: 0, missing_docs: REQUIRED_DRIVER_DOCS, rejected_docs: [],
    contact_count: 0, last_contact_at: null, last_contact_by: null,
    last_contact_channel: null, last_contact_note: null,
  };
}

const pending = signup('a', 'Álamo Azul');
const history = {
  contact_count: 1, last_contact_at: at, last_contact_by: 'Equipo de prueba',
  last_contact_channel: 'otro', last_contact_note: 'Pendiente de revisión',
};

beforeEach(() => {
  backend = installFakeSupabase();
  backend.onPath(list, () => json([pending]));
});

afterEach(() => {
  // No message, direct table write, or request outside the two simulated RPCs.
  for (const request of backend.requests) {
    expect(request.method).toBe('POST');
    expect([list, log]).toContain(request.path);
  }
  expect(document.querySelector('a[href^="https:"]')).toBeNull();
});

async function open(role: PanelRole = 'operator') {
  panel.role = role;
  await renderScreen(() => <AdminToastProvider><IncompleteDrivers /></AdminToastProvider>);
}

// The table and phone cards repeat the action. Only one signup is shown when opening the form.
async function openLog() {
  await press(queryAllButtons(label('action_mark_contacted'))[0]!);
  expect(screenText()).toContain(label('dialog_title'));
  await selectOption(channel(), 'otro');
}

describe('incomplete signup filters', () => {
  it('keeps rejected uploads separate from missing files and identifies a completed document set', async () => {
    backend.onPath(list, () => json([
      pending,
      {
        ...signup('b', 'Bosque Verde'), rejected_docs: ['selfie'],
        missing_docs: REQUIRED_DRIVER_DOCS.filter(doc => doc !== 'selfie'),
      },
      { ...signup('c', 'Cielo Claro'), docs_uploaded: 5, missing_docs: [] },
    ]));
    await open();
    await press(tab('no_docs', 1));
    expect(screenText()).toContain(pending.full_name);
    expect(screenText()).not.toContain('Bosque Verde');
    await press(tab('partial', 2));
    expect(screenText()).not.toContain(pending.full_name);
    expect(screenText()).toContain('Bosque Verde');
    expect(screenText()).toContain(label('doc_rejected', { doc: driverDocLabel('selfie') }));
    expect(screenText()).toContain('Cielo Claro');
    expect(screenText()).toContain(label('docs_complete'));
    expect(backend.requests).toHaveLength(1);
  });

  it('combines accent-insensitive search with contact status and requires three phone digits', async () => {
    backend.onPath(list, () => json([
      pending, { ...signup('b', 'Álamo Verde'), phone: '00-123', ...history },
      signup('c', 'Cielo Claro'),
    ]));
    await open();
    const search = getField(label('search_placeholder'));
    await typeInto(search, '  ALAMO  ');
    await press(tab('contacted', 1));
    expect(screenText()).toContain('Álamo Verde');
    expect(screenText()).not.toContain('Álamo Azul');
    await press(tab('all', 2));
    expect(screenText()).toContain('Álamo Azul');
    expect(screenText()).not.toContain('Cielo Claro');
    await typeInto(search, '12');
    expect(screenText()).toContain(label('no_results_title'));
    expect(isDisabled(getButton(label('export_csv')))).toBe(true);
    await typeInto(search, '1-23');
    expect(screenText()).toContain('Álamo Verde');
    expect(screenText()).not.toContain('Álamo Azul');
    await press(getButton(tr('common.clear_search', { ns: 'admin' })));
    expect(screenText()).toContain('Cielo Claro');
    expect(backend.requests).toHaveLength(1);
  });

  it.each([
    ['PGRST202', 'error_missing'],
    ['PGRST000', 'error_generic'],
  ])('distinguishes %s from an empty list and retries the read', async (code, key) => {
    backend.onPath(list, () => json({ code, message: 'Consulta no disponible' }, { status: 400 }));
    await open();
    expect(screenText()).toContain(label(key));
    expect(screenText()).not.toContain(label('empty_title'));
    backend.onPath(list, () => json([]));
    await press(getButton(label('retry')));
    expect(screenText()).toContain(label('empty_title'));
    expect(screenText()).not.toContain(label('error_title'));
    expect(backend.requests.map(r => r.path)).toEqual([list, list]);
  });
});

describe('follow-up history', () => {
  it('marketing can read the last note and channel without a logging action', async () => {
    backend.onPath(list, () => json([{ ...pending, ...history }]));
    await open('marketing');
    await press(tab('contacted', 1));
    expect(screenText()).toContain(history.last_contact_note);
    expect(screenText()).toContain(label('channel_otro'));
    expect(queryAllButtons(label('action_mark_contacted'))).toHaveLength(0);
    expect(backend.requests.map(r => r.path)).toEqual([list]);
  });

  it.each(['operator', 'admin', 'super_admin'] as const)(
    '%s records a note once and sees the updated follow-up after refresh', async role => {
      const save = deferred();
      backend.onPath(log, () => save.promise);
      await open(role);
      await press(tab('uncontacted', 1));
      await openLog();
      await typeInto(note(), `  ${history.last_contact_note}  `);
      await press(getButton(label('save_contact')));
      const saving = getButton(label('saving'));
      expect(isDisabled(saving)).toBe(true);
      expect(isDisabled(getButton(label('cancel')))).toBe(true);
      await press(saving);
      backend.onPath(list, () => json([{ ...pending, ...history }]));
      save.release(json({ success: true, id: 'entry' }));
      await waitFor(() => expect(screenText()).toContain(label('no_results_title')));
      expect(screenText()).toContain(label('toast_logged', { name: pending.full_name }));
      expect(document.querySelector('[role="dialog"]')).toBeNull();
      await press(tab('contacted', 1));
      expect(screenText()).toContain(history.last_contact_note);
      expect(screenText()).toContain(label('contact_count_one'));
      expect(backend.requests.map(r => r.path)).toEqual([list, log, list]);
      expect(backend.requests[1]!.body).toEqual({
        p_driver_profile_id: pending.driver_profile_id, p_channel: 'otro', p_note: history.last_contact_note,
      });
    },
  );

  it('cancels a draft without writing and retains the next note when the server refuses it', async () => {
    backend.onPath(log, () => json({ error: 'self_action' }));
    await open();
    await openLog();
    await typeInto(note(), 'Borrador');
    await press(getButton(label('cancel')));
    expect(backend.requests.map(r => r.path)).toEqual([list]);
    await openLog();
    expect(note().value).toBe('');
    await typeInto(note(), 'Nueva nota');
    await press(getButton(label('save_contact')));
    expect(screenText()).toContain(tr('ops_errors.self_action', { ns: 'admin' }));
    expect(screenText()).not.toContain(label('toast_logged', { name: pending.full_name }));
    expect(note().value).toBe('Nueva nota');
    expect(channel().value).toBe('otro');
    expect(isDisabled(getButton(label('save_contact')))).toBe(false);
    expect(backend.requests.map(r => r.path)).toEqual([list, log]);
  });

  it('reports a saved note and a failed reload separately without repeating the write', async () => {
    backend.onPath(log, () => {
      backend.onPath(list, () => json({ message: 'Lista no disponible' }, { status: 400 }));
      return json({ success: true, id: 'entry' });
    });
    await open();
    await openLog();
    await typeInto(note(), '   ');
    await press(getButton(label('save_contact')));
    expect(screenText()).toContain(label('toast_reload_failed'));
    expect(screenText()).not.toContain(label('error_title'));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(tab('all', 1)).toBeDefined();
    expect(backend.requests.map(r => r.path)).toEqual([list, log, list]);
    expect(backend.requests[1]!.body).toEqual({
      p_driver_profile_id: pending.driver_profile_id, p_channel: 'otro', p_note: null,
    });
  });

  it('returns to the preceding page when its last uncontacted signup leaves the filter', async () => {
    const rows = Array.from({ length: 26 }, (_, i) => signup(String(i), `Ficha ${i + 1}`));
    backend.onPath(list, () => json(rows));
    backend.onPath(log, () => {
      backend.onPath(list, () => json(rows.map((row, i) => i === 25 ? { ...row, ...history } : row)));
      return json({ success: true, id: 'entry' });
    });
    await open();
    await press(tab('uncontacted', 26));
    await press(getButton(tr('pagination.next_page', { ns: 'admin' })));
    expect(screenText()).toContain('Ficha 26');
    await openLog();
    await press(getButton(label('save_contact')));
    expect(backend.requests[1]!.body).toMatchObject({ p_driver_profile_id: 'profile-25' });
    expect(screenText()).toContain('Ficha 25');
    expect(screenText()).not.toContain(label('no_results_title'));
    expect(isDisabled(getButton(tr('pagination.previous_page', { ns: 'admin' })))).toBe(true);
  });
});
