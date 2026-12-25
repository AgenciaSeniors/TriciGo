// ============================================================
// TG-390: only the newest read of the driver's trusted contacts decides what the
// screen shows.
//
// On a bad connection the list is read again (a contact is added, the list is
// pulled) before the first answer arrives. The older read then ended last and
// won: its failure replaced the loaded list with the error screen, and its rows
// hid the contact just added. Also: after "Reintentar" the screen said there were
// no contacts until the retry answered.
//
// The same for the driver's own delete or switch: a read from before it brought
// the contact back, or turned the switch back. That read is asked again after the
// change: it can bring what the change does not (TG-481).
// ============================================================

import { act } from 'react';
import { Alert, type AlertButton } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

// What the app calls after a contact is added and on a pull.
const app = vi.hoisted(() => ({ onAdded: (_contact: unknown) => {}, pull: () => {}, pulling: false }));
vi.mock('@/components/AddContactSheet', () => ({
  AddContactSheet: (props: { onAdded: (contact: unknown) => void }) => { app.onAdded = props.onAdded; return null; },
}));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const React = await import('react');
  const ScrollView = (props: { refreshControl?: { props: { onRefresh: () => void; refreshing: boolean } } }) => {
    if (props.refreshControl) {
      app.pull = props.refreshControl.props.onRefresh;
      app.pulling = props.refreshControl.props.refreshing;
    }
    return React.createElement(rn.ScrollView as never, props);
  };
  return { ...rn, ScrollView };
});

const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Conductor Prueba', role: 'driver', level: 'bronce', is_active: true };
const contact = (name: string) => ({
  id: name, user_id: USER.id, name, phone: '+5350000002', relationship: '', auto_share: true, is_emergency: false, created_at: '2026-12-10T15:00:00Z',
});

let backend: FakeSupabase;

beforeEach(async () => {
  backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  await backend.signIn({ id: USER.id, phone: USER.phone });
  useAuthStore.getState().setUser(USER as never);
});

const retry = () => queryAllButtons(tr('retry'));
const none = () => tr('trusted_contacts.no_contacts');
const down = () => json({ code: 'PGRST002', message: 'schema cache', details: null, hint: null }, { status: 503 });

/** Holds every read of the list until the test answers it, in the order they started. */
function holdReads() {
  const reads: { rows: (rows: unknown[]) => Promise<void>; fail: () => Promise<void> }[] = [];
  backend.onPath('/rest/v1/trusted_contacts', () => new Promise<Response>((resolve) => {
    const settle = async (res: Response) => { await act(async () => { resolve(res); }); await flush(); };
    reads.push({ rows: (rows) => settle(json(rows)), fail: () => settle(down()) });
  }));
  return reads;
}

describe.each([['a contact added', () => app.onAdded(contact('Beto'))], ['a pull', () => app.pull()]])(
  'the older read, when it ends after the one of %s',
  (_, readAgain) => {
    async function openWithTwoReads() {
      const reads = holdReads();
      await renderScreen(TrustedContactsScreen);
      await waitFor(() => expect(reads).toHaveLength(1));
      await act(async () => { readAgain(); });
      await waitFor(() => expect(reads).toHaveLength(2));
      return { older: reads[0]!, newer: reads[1]! };
    }

    it('does not replace the list with its failure', async () => {
      const { older, newer } = await openWithTwoReads();
      await newer.rows([contact('Ana'), contact('Beto')]);
      await older.fail();
      expect(retry()).toHaveLength(0);
      expect(screenText()).toContain('Beto');
    });

    it('does not bring back its older rows', async () => {
      const { older, newer } = await openWithTwoReads();
      await newer.rows([contact('Ana'), contact('Beto')]);
      await older.rows([contact('Ana')]);
      expect(screenText()).toContain('Beto');
    });
  },
);

it('does not say there are no contacts while a retry is pending, and a retry that fails offers another', async () => {
  backend.onPath('/rest/v1/trusted_contacts', down);
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => expect(retry()).toHaveLength(1));
  const reads = holdReads();
  await press(retry()[0]!);
  await waitFor(() => expect(reads).toHaveLength(1));
  expect(retry()).toHaveLength(0);
  expect(screenText()).not.toContain(none());
  await reads[0]!.fail();
  expect(retry()).toHaveLength(1);
  expect(screenText()).not.toContain(none());

  await press(retry()[0]!);
  await waitFor(() => expect(reads).toHaveLength(2));
  await reads[1]!.rows([]);
  expect(retry()).toHaveLength(0);
  expect(screenText()).toContain(none());
});

it('a pull shows the new list, and a pull that fails offers the retry', async () => {
  backend.onPath('/rest/v1/trusted_contacts', () => json([contact('Ana')]));
  await renderScreen(TrustedContactsScreen);
  await waitFor(() => expect(screenText()).toContain('Ana'));
  backend.onPath('/rest/v1/trusted_contacts', () => json([contact('Beto')]));
  await act(async () => { app.pull(); });
  await waitFor(() => expect(screenText()).toContain('Beto'));
  backend.onPath('/rest/v1/trusted_contacts', down);
  await act(async () => { app.pull(); });
  await waitFor(() => expect(retry()).toHaveLength(1));
});

describe('a read from before a delete or a switch', () => {
  /** What the server holds: a write changes it, and a read answers what it held when it started. */
  let stored: ReturnType<typeof contact>[];
  let write: 'ok' | 'fail';
  let held: { answer: () => Promise<void>; fail: () => Promise<void> }[] | null;

  beforeEach(async () => {
    stored = [contact('Ana'), contact('Beto')];
    write = 'ok';
    held = null;
    backend.onPath('/rest/v1/trusted_contacts', (req) => {
      if (req.method !== 'GET') {
        if (write === 'fail') return down();
        const id = new URL(req.path, 'https://example.invalid').searchParams.get('id')!.slice('eq.'.length);
        if (req.method === 'DELETE') {
          stored = stored.filter((c) => c.id !== id);
          return new Response(null, { status: 204 });
        }
        stored = stored.map((c) => (c.id === id ? { ...c, ...(req.body as object) } : c));
        return json(stored.find((c) => c.id === id));
      }
      const rows = json(stored);
      if (!held) return rows;
      const reads = held;
      return new Promise<Response>((resolve) => {
        const settle = async (res: Response) => { await act(async () => { resolve(res); }); await flush(); };
        reads.push({ answer: () => settle(rows), fail: () => settle(down()) });
      });
    });
    await renderScreen(TrustedContactsScreen);
    await waitFor(() => expect(screenText()).toContain('Beto'));
  });

  const pull = () => act(async () => { app.pull(); });
  async function hold(start: () => Promise<void>) {
    held = [];
    await start();
    await waitFor(() => expect(held).toHaveLength(1));
    return held[0]!;
  }
  const writes = () => backend.requests.filter((r) => r.path.startsWith('/rest/v1/trusted_contacts') && r.method !== 'GET').length;

  async function removeBeto() {
    const before = writes();
    const alert = vi.spyOn(Alert, 'alert');
    const trash = document.querySelectorAll<HTMLElement>('[data-icon="Ionicons:trash-outline"]');
    await press(trash[trash.length - 1]!);
    const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
    await act(async () => { void buttons.find((b) => b.style === 'destructive')!.onPress!(); });
    await waitFor(() => expect(writes()).toBe(before + 1));
    await flush();
  }
  const share = (name: string) =>
    document.querySelector<HTMLInputElement>(`input[role="switch"][aria-label="${tr('trusted_contacts.auto_share')}, ${name}"]`)!;
  async function switchAna() {
    const before = writes();
    await press(share('Ana'));
    await waitFor(() => expect(writes()).toBe(before + 1));
    await flush();
  }

  describe('a pull', () => {
    const start = pull;
    it('does not bring back the contact just deleted', async () => {
      const old = await hold(start);
      await removeBeto();
      expect(screenText()).not.toContain('Beto');
      await old.answer();
      expect(screenText()).not.toContain('Beto');
      expect(screenText()).toContain('Ana');
    });

    it('does not turn the switch back', async () => {
      const old = await hold(start);
      await switchAna();
      expect(share('Ana').checked).toBe(false);
      await old.answer();
      expect(share('Ana').checked).toBe(false);
    });

    it('that fails after the write shows no error', async () => {
      const old = await hold(start);
      await removeBeto();
      await old.fail();
      expect(retry()).toHaveLength(0);
      expect(screenText()).toContain('Ana');
    });

    it.each([['delete', removeBeto], ['switch', switchAna]] as const)('still changes the list when the %s failed', async (__, act_) => {
      stored = [contact('Ana'), contact('Carla')];
      const old = await hold(start);
      write = 'fail';
      await act_();
      expect(screenText()).toContain('Beto');
      await old.answer();
      expect(screenText()).toContain('Carla');
      expect(screenText()).not.toContain('Beto');
      expect(app.pulling).toBe(false);
    });
  });

  it.each([['delete', removeBeto], ['switch', switchAna]] as const)('a pull cut by a %s is asked again, and brings what was new', async (_, act_) => {
    stored = [...stored, contact('Carla')];
    const old = await hold(pull);
    expect(app.pulling).toBe(true);
    await act_();
    await waitFor(() => expect(held).toHaveLength(2));
    await old.answer();
    expect(screenText()).not.toContain('Carla');
    expect(app.pulling).toBe(true);
    await held![1]!.answer();
    expect(screenText()).toContain('Carla');
    expect(app.pulling).toBe(false);
  });

  it('a read that starts after the delete does change the list, and its spinner is its own', async () => {
    const old = await hold(pull);
    await removeBeto();
    stored = [...stored, contact('Carla')];
    await pull();
    // The first pull, the one asked again after the delete, and this one.
    await waitFor(() => expect(held).toHaveLength(3));
    expect(app.pulling).toBe(true);
    await old.answer();
    await held![1]!.answer();
    expect(app.pulling).toBe(true);
    await held![2]!.answer();
    expect(app.pulling).toBe(false);
    expect(screenText()).toContain('Carla');
    expect(screenText()).not.toContain('Beto');
  });
});
