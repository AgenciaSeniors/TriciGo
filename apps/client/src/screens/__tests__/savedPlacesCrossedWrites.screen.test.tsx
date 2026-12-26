// ============================================================
// TG-458: in Saved places every change sends the whole list, and it was worked out from the list on
// the screen at the tap, with the place found by its position. Two changes that crossed on a slow
// connection undid each other: a deleted place came back, or the one just added was lost.
//
// Now a change waits for the one before it, starts from the list that one left, and finds its place
// by which one it is.
// ============================================================

import { act } from 'react';
import { Alert, type AlertButton } from 'react-native';
import Toast from 'react-native-toast-message';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, queryAllButtons, renderScreen, screenText, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json, type FakeSupabase } from '@tricigo/screen-test/fakeSupabase';
import { tr } from '@tricigo/screen-test/i18n';
import type { SavedLocation } from '@tricigo/types';
import { recentAddressService } from '@/services/recentAddresses';
import { useAuthStore } from '@/stores/auth.store';
import SavedLocationsScreen from '../../../app/profile/saved-locations';

const app = vi.hoisted(() => ({ pull: () => {} }));
vi.mock('react-native', async (importOriginal) => {
  const rn = await importOriginal<typeof import('react-native')>();
  const React = await import('react');
  type Props = { refreshControl?: { props: { onRefresh: () => void } } };
  const FlatList = (props: Props) => {
    if (props.refreshControl) app.pull = props.refreshControl.props.onRefresh;
    return React.createElement(rn.FlatList as never, props);
  };
  return { ...rn, FlatList };
});

const USER = { id: '11111111-1111-4111-8111-111111111111', phone: '+5350000001', full_name: 'Pasajera Prueba', role: 'customer', level: 'bronce', is_active: true };
const OTHER = { ...USER, id: '22222222-2222-4222-8222-222222222222', full_name: 'Otra Pasajera' };
const place = (label: string): SavedLocation => ({ label, address: `Calle de ${label}`, latitude: 23.1, longitude: -82.4 });

/** The labels the server holds. A write replaces them when it is answered, as a slow connection does. */
let stored: SavedLocation[];
let slow: boolean;
/** The places of the other account, which nothing here may change. */
let others: SavedLocation[];
/** `apply`: the server has it, its answer has not come. `lost`: it has it, and the answer is an error. */
let pending: { sent: string[]; apply: () => void; ok: () => Promise<void>; fail: () => Promise<void>; lost: () => Promise<void> }[];
/** While set, the reads wait for it. */
let readGate: Promise<void> | null;
let backend: FakeSupabase;
let unmount: () => Promise<void>;
const labels = (list: SavedLocation[]) => list.map((l) => l.label);
const onServer = () => labels(stored);

beforeEach(async () => {
  stored = ['Casa', 'Gimnasio', 'Oficina'].map(place);
  slow = true;
  others = ['Playa', 'Taller', 'Finca'].map(place);
  pending = [];
  readGate = null;
  backend = installFakeSupabase();
  await recentAddressService.add('Avenida 5ta, Playa', 23.12, -82.43);
  const profile = () => ({ id: 'cp-1', user_id: USER.id, default_payment_method: 'cash', saved_locations: stored });
  backend.onPath('/rest/v1/customer_profiles', async (req) => {
    const isOther = req.path.includes(OTHER.id) || req.path.includes('cp-2');
    if (req.method !== 'PATCH' && readGate) await readGate;
    if (req.method !== 'PATCH') return json([isOther ? { ...profile(), id: 'cp-2', user_id: OTHER.id, saved_locations: others } : profile()]);
    const next = (req.body as { saved_locations: SavedLocation[] }).saved_locations;
    if (isOther) { others = next; return json(profile()); }
    const commit = () => { stored = next; return json(profile()); };
    if (!slow) return commit();
    return new Promise<Response>((resolve) => {
      const settle = async (res: Response) => { await act(async () => { resolve(res); }); await flush(); };
      pending.push({
        sent: labels(next),
        ok: () => settle(commit()),
        apply: () => { commit(); },
        fail: () => settle(json({ message: 'offline' }, { status: 503 })),
        lost: () => { commit(); return settle(json({ message: 'offline' }, { status: 503 })); },
      });
    });
  });
  useAuthStore.getState().setUser(USER as never);
  unmount = (await renderScreen(SavedLocationsScreen)).unmount;
  await waitFor(() => expect(screenText()).toContain('Calle de Oficina'));
});

/** The places in the list, in order (each address appears once per row). */
const onScreen = () => [...screenText().matchAll(/Calle de (\p{L}+?)(?=\p{Lu}|\P{L}|$)|Avenida 5ta/gu)].map((m) => m[1] ?? 'Nuevo');

async function askToDelete(index: number) {
  const alert = vi.spyOn(Alert, 'alert');
  await press(queryAllButtons(tr('delete'))[index]!);
  const buttons = alert.mock.calls.at(-1)![2] as AlertButton[];
  return () => act(async () => { void buttons.find((b) => b.style === 'destructive')!.onPress!(); });
}
const remove = async (index: number) => { await (await askToDelete(index))(); await flush(); };
const openEditor = (index: number) => press(queryAllButtons(tr('profile.edit_location'))[index]!);
async function fillNew(label: string) {
  await press(getButton(tr('profile.add_location')));
  await typeInto(getField(tr('profile.location_label')), label);
  await act(async () => getField(tr('profile.location_address_placeholder')).focus());
  await press(await waitFor(() => getByText('Avenida 5ta, Playa')));
}
const save = async () => { await press(getButton(tr('save'))); await flush(); };
/** Answers every write in the order it was sent, also the ones that start meanwhile. */
async function answerAll() {
  for (let i = 0; i < pending.length; i++) await pending[i]!.ok();
}
const lastToast = () => vi.mocked(Toast.show).mock.calls.at(-1)![0];

describe('Saved places: two changes that cross', () => {
  it('two deletes in a row leave neither place', async () => {
    await remove(1);
    await remove(0);
    await answerAll();
    expect(onServer()).toEqual(['Oficina']);
    expect(onScreen()).toEqual(['Oficina']);
  });

  it('a place being saved survives a delete made after Cancel', async () => {
    await fillNew('Nuevo');
    await save();
    await press(getButton(tr('cancel')));
    await remove(1);
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Oficina', 'Nuevo']);
    expect(queryAllButtons(tr('delete'))).toHaveLength(3);
  });

  it('confirming a delete after a refresh removes that place and no other', async () => {
    const confirm = await askToDelete(1);
    // Another place came first in the list meanwhile, from the web for example.
    stored = ['Escuela', 'Casa', 'Gimnasio', 'Oficina'].map(place);
    await act(async () => { app.pull(); });
    await waitFor(() => expect(screenText()).toContain('Calle de Escuela'));
    await confirm();
    await flush();
    await answerAll();
    expect(onServer()).toEqual(['Escuela', 'Casa', 'Oficina']);
    expect(onScreen()).toEqual(['Escuela', 'Casa', 'Oficina']);
  });

  it('an edit saved after a refresh changes that place and no other', async () => {
    await openEditor(1);
    stored = ['Escuela', 'Casa', 'Gimnasio', 'Oficina'].map(place);
    await act(async () => { app.pull(); });
    await waitFor(() => expect(screenText()).toContain('Calle de Escuela'));
    await typeInto(getField(tr('profile.location_label')), 'Gimnasio nuevo');
    await save();
    await answerAll();
    expect(onServer()).toEqual(['Escuela', 'Casa', 'Gimnasio nuevo', 'Oficina']);
  });

  it('one of two equal places goes, not both', async () => {
    slow = false;
    stored = ['Casa', 'Gimnasio', 'Gimnasio'].map(place);
    await act(async () => { app.pull(); });
    await waitFor(() => expect(screenText()).not.toContain('Calle de Oficina'));
    await remove(2);
    expect(onServer()).toEqual(['Casa', 'Gimnasio']);
  });

  describe('two equal places with another one between them', () => {
    beforeEach(async () => {
      stored = ['Gimnasio', 'Casa', 'Gimnasio'].map(place);
      await act(async () => { app.pull(); });
      await waitFor(() => expect(onScreen()).toEqual(['Gimnasio', 'Casa', 'Gimnasio']));
    });
    const refresh = async () => { await act(async () => { app.pull(); }); await flush(); };

    it.each([
      ['ahead of the delete', () => undefined, 2],
      ['with the delete done', () => pending[0]!.apply(), 1],
    ])('both can be deleted with a refresh in the middle, %s', async (_when, reach, last) => {
      await remove(0);
      reach();
      await refresh();
      await remove(last);
      await answerAll();
      expect(onServer()).toEqual(['Casa']);
      expect(onScreen()).toEqual(['Casa']);
    });

    it.each([
      ['did not have it', (n: number) => pending[n]!.fail(), ['Gimnasio', 'Casa']],
      ['had it', (n: number) => pending[n]!.lost(), ['Casa']],
    ])('after a delete that failed, when the server %s, the other one is the one that goes', async (_what, end, left) => {
      await remove(0);
      const confirm = await askToDelete(2);
      await end(0);
      await refresh();
      await confirm();
      await flush();
      expect(pending[1]!.sent).toEqual(left);
      await pending[1]!.ok();
      expect(onServer()).toEqual(left);
    });
  });
});

describe('Saved places: another account signs in with changes on their way', () => {
  it('keeps each list to its own account', async () => {
    await remove(1);
    await remove(0);
    await act(async () => { useAuthStore.getState().setUser(OTHER as never); });
    await waitFor(() => expect(onScreen()).toEqual(['Playa', 'Taller', 'Finca']));
    await answerAll();
    expect(onServer()).toEqual(['Oficina']);
    expect(labels(others)).toEqual(['Playa', 'Taller', 'Finca']);
    expect(onScreen()).toEqual(['Playa', 'Taller', 'Finca']);
  });
});

describe('Saved places: a write that fails', () => {
  it('loses and invents nothing, and the next one starts from what the server has', async () => {
    await remove(1);
    await remove(0);
    await pending[0]!.fail();
    await waitFor(() => expect(pending).toHaveLength(2));
    await pending[1]!.ok();
    expect(onServer()).toEqual(['Gimnasio', 'Oficina']);
    expect(onScreen()).toEqual(['Gimnasio', 'Oficina']);
  });

  it('keeps the form open with what the rider wrote', async () => {
    await fillNew('Nuevo');
    await save();
    await pending[0]!.fail();
    expect(getField(tr('profile.location_label')).value).toBe('Nuevo');
    await save();
    await pending[1]!.ok();
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina', 'Nuevo']);
  });
});

describe('Saved places: a place deleted while its form is open', () => {
  it('does not come back when the edit is saved, and says so', async () => {
    await remove(1);
    await openEditor(1);
    await typeInto(getField(tr('profile.location_label')), 'Gimnasio nuevo');
    await save();
    await answerAll();
    expect(pending.map((w) => w.sent)).toEqual([['Casa', 'Oficina']]);
    expect(onServer()).toEqual(['Casa', 'Oficina']);
    expect(lastToast()).toMatchObject({ type: 'error', text1: tr('web.location_edit_gone') });
  });
});

describe('Saved places: a save that ends late', () => {
  it('does not close or empty the form opened after it', async () => {
    await fillNew('Nuevo');
    await save();
    await press(getButton(tr('cancel')));
    await openEditor(0);
    await typeInto(getField(tr('profile.location_label')), 'Casa de Ana');
    await answerAll();
    expect(getField(tr('profile.location_label')).value).toBe('Casa de Ana');
    await save();
    await answerAll();
    expect(onServer()).toEqual(['Casa de Ana', 'Gimnasio', 'Oficina', 'Nuevo']);
  });

  it('is sent once when Save is tapped twice', async () => {
    await fillNew('Nuevo');
    const button = getButton(tr('save'));
    await act(async () => { button.click(); button.click(); });
    await flush();
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina', 'Nuevo']);
  });
});

describe('Saved places: a refresh that is ahead of the write', () => {
  // The server has the change and the refresh brings it, but the write has not been answered yet.
  it('a place just added can be deleted', async () => {
    await fillNew('Nuevo');
    await save();
    await press(getButton(tr('cancel')));
    pending[0]!.apply();
    await act(async () => { app.pull(); });
    await waitFor(() => expect(queryAllButtons(tr('delete'))).toHaveLength(4));
    await remove(3);
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina']);
    expect(queryAllButtons(tr('delete'))).toHaveLength(3);
  });

  it('a place just edited can be deleted', async () => {
    await openEditor(1);
    await typeInto(getField(tr('profile.location_label')), 'Piscina');
    await save();
    await press(getButton(tr('cancel')));
    pending[0]!.apply();
    await act(async () => { app.pull(); });
    await waitFor(() => expect(screenText()).toContain('Piscina'));
    await remove(1);
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Oficina']);
    expect(screenText()).not.toContain('Piscina');
  });
});

describe('Saved places: without a list to start from', () => {
  it('back to the first account before its places are read: a new place never replaces them', async () => {
    let release!: () => void;
    readGate = new Promise<void>((resolve) => { release = resolve; });
    await act(async () => { useAuthStore.getState().setUser(OTHER as never); });
    await act(async () => { useAuthStore.getState().setUser(USER as never); });
    await fillNew('Nuevo');
    await save();
    expect(pending).toHaveLength(0);
    await act(async () => { release(); });
    await waitFor(() => expect(pending).toHaveLength(1));
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina', 'Nuevo']);
    expect(labels(others)).toEqual(['Playa', 'Taller', 'Finca']);
  });

  it('a form opened with one account is not saved in another', async () => {
    slow = false;
    await fillNew('Privado');
    await act(async () => { useAuthStore.getState().setUser(OTHER as never); });
    await waitFor(() => expect(onScreen()).toEqual(['Playa', 'Taller', 'Finca']));
    expect(screenText()).not.toContain('Avenida 5ta');
    for (const button of queryAllButtons(tr('save'))) await press(button);
    await flush();
    expect(labels(others)).toEqual(['Playa', 'Taller', 'Finca']);
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina']);
  });
});

describe('Saved places: the screen opened again with a delete on its way', () => {
  it('the next delete does not bring that place back', async () => {
    await remove(1);
    await unmount();
    unmount = (await renderScreen(SavedLocationsScreen)).unmount;
    await waitFor(() => expect(screenText()).toContain('Calle de Oficina'));
    await remove(0);
    await answerAll();
    expect(onServer()).toEqual(['Oficina']);
    expect(onScreen()).toEqual(['Oficina']);
  });
});

describe('Saved places: a change that ends after the screen is gone', () => {
  it('is saved, and says nothing to the account that looks now', async () => {
    await fillNew('Nuevo');
    await save();
    await unmount();
    await act(async () => { useAuthStore.getState().setUser(OTHER as never); });
    unmount = (await renderScreen(SavedLocationsScreen)).unmount;
    await waitFor(() => expect(onScreen()).toEqual(['Playa', 'Taller', 'Finca']));
    vi.mocked(Toast.show).mockClear();
    await answerAll();
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina', 'Nuevo']);
    expect(labels(others)).toEqual(['Playa', 'Taller', 'Finca']);
    expect(Toast.show).not.toHaveBeenCalled();
  });
});

describe('Saved places: a write whose answer was lost', () => {
  it('a delete the server did keeps done when the next one goes', async () => {
    await remove(1);
    await remove(0);
    await pending[0]!.lost();
    await waitFor(() => expect(pending).toHaveLength(2));
    await pending[1]!.ok();
    expect(onServer()).toEqual(['Oficina']);
    expect(onScreen()).toEqual(['Oficina']);
  });

  it('a new place the server has is not added again by the retry', async () => {
    await fillNew('Nuevo');
    await save();
    await pending[0]!.lost();
    expect(getField(tr('profile.location_label')).value).toBe('Nuevo');
    await save();
    await answerAll();
    expect(pending).toHaveLength(1);
    expect(onServer()).toEqual(['Casa', 'Gimnasio', 'Oficina', 'Nuevo']);
    expect(lastToast()).toMatchObject({ type: 'success' });
  });
});
