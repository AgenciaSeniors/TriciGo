// ============================================================
// TG-390: only the newest read of the driver's trusted contacts decides what the
// screen shows.
//
// On a bad connection the list is read again (a contact is added, the list is
// pulled) before the first answer arrives. The older read then ended last and
// won: its failure replaced the loaded list with the error screen, and its rows
// hid the contact just added. Also: after "Reintentar" the screen said there were
// no contacts until the retry answered.
// ============================================================

import { act } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, press, queryAllButtons, renderScreen, screenText, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import { useAuthStore } from '@/stores/auth.store';
import TrustedContactsScreen from '../../../app/profile/trusted-contacts';

// What the app calls after a contact is added and on a pull.
const app = vi.hoisted(() => ({ onAdded: () => {}, pull: () => {} }));
vi.mock('@/components/AddContactSheet', () => ({
  AddContactSheet: (props: { onAdded: () => void }) => { app.onAdded = props.onAdded; return null; },
}));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const React = await import('react');
  const ScrollView = (props: { refreshControl?: { props: { onRefresh: () => void } } }) => {
    if (props.refreshControl) app.pull = props.refreshControl.props.onRefresh;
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

describe.each([['a contact added', () => app.onAdded()], ['a pull', () => app.pull()]])(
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
