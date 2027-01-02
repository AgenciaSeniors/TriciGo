// A fleet in both apps (TG-18, the cross-review of PR #2229): a request, and the
// invitation of a driver, are saved whole or not at all (00885), so what the app
// confirms is what the server has, whatever happened to the answer before and
// whatever the owner changed between one try and the next.
//
// The server keeps what it is asked and can lose the answer. The service asks
// once more by itself, so an answer is lost for the person when two are.

import type { ComponentType } from 'react';
import { Alert, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fleetService } from '@tricigo/api';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from './dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from './fakeSupabase';
import { changeFleet, submitFleetRequest, type FakeCompany, type FakeDriver, type FakeFleet, type FleetTables } from './fleetServer';
import { tr } from './i18n';
import AsyncStorage from './stubs/async-storage';
import { refocusScreens, router, setSearchParams } from './stubs/expo-router';
import Toast from './stubs/toast-message';
import { installWebLocks, removeWebLocks } from './webLocks';

const OWNER = '00000000-0000-4000-8000-0000000f1ee7';
const PHONE = '+5351234567';
const STORED = `tricigo:fleet-request:${OWNER}`;
const SUBMIT = '/rest/v1/rpc/submit_fleet_request';
const CHANGE = '/rest/v1/rpc/change_fleet';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
type Asked = 'request' | 'change';

const fleet = (key: string, options?: Record<string, unknown>) => tr(`fleet.${key}`, { ns: 'driver', ...options });
const timedOut = () => json({ message: 'The upstream server is timing out' }, { status: 504 });
const refused = () => json({ code: 'XX000', message: 'could not query the database for the schema cache' }, { status: 400 });

function fleetServer() {
  const backend: FakeSupabase = installFakeSupabase();
  const server = {
    backend,
    companies: [], fleets: [], drivers: [], receipts: new Map(),
    /** How many answers to this do not arrive: the server did what it was asked. */
    lose: {} as Partial<Record<Asked, number>>,
    /** The next time this is asked, the server does nothing and fails. */
    fail: new Set<Asked>(),
    /** A request waits for this. */
    held: undefined as Promise<void> | undefined,
    /** What the phone had stored when each request arrived. */
    storedAtSend: [] as (string | null)[],
  } as FleetTables & { backend: FakeSupabase; lose: Partial<Record<Asked, number>>; fail: Set<Asked>; held?: Promise<void>; storedAtSend: (string | null)[] };

  const answer = (what: Asked, work: () => unknown) => {
    if (server.fail.delete(what)) return refused();
    const said = work();
    if (server.lose[what]) {
      server.lose[what]! -= 1;
      return timedOut();
    }
    return said instanceof Response ? said : json(said);
  };
  const asks = (req: FakeRequest, column: string) =>
    new URL(req.path, 'https://screen-test.invalid').searchParams.get(column)?.replace(/^(eq\.|in\.\()|\)$/g, '');
  const matching = <T extends object>(req: FakeRequest, rows: T[], columns: (keyof T & string)[]) =>
    rows.filter((row) => columns.every((column) => asks(req, column)?.includes(String(row[column])) ?? true));

  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_my_fleet_memberships', () => json([]));
  backend.onPath(SUBMIT, async (req) => {
    await server.held;
    server.storedAtSend.push(await AsyncStorage.getItem(STORED).catch(() => null));
    return answer('request', () => submitFleetRequest(server, OWNER, req.body));
  });
  backend.onPath(CHANGE, (req) => answer('change', () => changeFleet(server, OWNER, req.body)));
  // Everything is written by the two functions above: the tables are only read.
  const read = <T extends object>(table: string, rows: () => T[], columns: (keyof T & string)[]) =>
    backend.onPath(`/rest/v1/${table}`, (req) => (req.method === 'GET' ? restRowsResponse(req, matching(req, rows(), columns)) : refused()));
  read('corporate_accounts', () => server.companies, ['id']);
  read('driver_fleets', () => server.fleets, ['id', 'corporate_account_id']);
  read('fleet_members', () => server.drivers, ['id', 'fleet_id']);
  return server;
}

/** The routes of an app, and `signIn` puts the person in its stores. */
export function fleetRequestCases(
  { Screen, AddDriver, EditFleet }: { Screen: ComponentType; AddDriver: ComponentType; EditFleet: ComponentType },
  signIn: (user: { id: string; phone: string }) => void,
): void {
  let server: ReturnType<typeof fleetServer>;
  const phone = Platform.OS;

  const open = async () => {
    const screen = await renderScreen(Screen);
    await waitFor(() => getButton(fleet('request_submit')));
    return screen;
  };
  const fill = async (name: string) => {
    await typeInto(getField(fleet('request_fleet_name')), name);
    await typeInto(getField(fleet('request_city')), 'La Habana');
    await press(getByText(fleet('vehicle_type.moto_standard')));
    await typeInto(getField(fleet('add_driver_name')), 'Yoel Pérez');
    await typeInto(getField(fleet('add_driver_phone')), '52345678');
  };
  const send = () => press(getButton(fleet('request_submit')));
  const failed = (times = 1) => waitFor(() => expect(Alert.alert).toHaveBeenCalledTimes(times));
  const sentWhole = () => waitFor(() => expect(screenText()).toContain(fleet('owner_in_review')));
  const stored = async () => (JSON.parse((await AsyncStorage.getItem(STORED)) ?? 'null') as { id: string } | null)?.id ?? null;
  const sentIds = () => server.backend.requests.filter((r) => r.path.startsWith(SUBMIT)).map((r) => (r.body as { p_request_id: string }).p_request_id);
  const names = () => server.drivers.map((d) => d.driver_name);
  const readOnly = () => Array.from(document.querySelectorAll<HTMLInputElement>('input')).map((input) => input.readOnly);

  /** The same request, sent whole from somewhere else: another tab, or this phone before it was closed. */
  const sentElsewhere = (requestId: string, name: string, driver: string) => submitFleetRequest(server, OWNER, {
    p_expected_user_id: OWNER, p_request_id: requestId, p_company: { name, contact_phone: PHONE, contact_email: null, tax_id: null },
    p_fleet: { name, city: 'La Habana', vehicle_types: ['moto_standard'] }, p_drivers: [{ driver_name: driver, driver_phone: '+5363334444' }],
  });

  beforeEach(async () => {
    server = fleetServer();
    await server.backend.signIn({ id: OWNER, phone: PHONE } as never);
    signIn({ id: OWNER, phone: PHONE });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    removeWebLocks();
    Object.assign(Platform, { OS: phone });
  });

  describe('a request for a fleet is saved whole, and once (TG-18)', () => {
    it('one answer that is lost is asked for again, and the person notices nothing', async () => {
      server.lose.request = 1;
      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      expect(Alert.alert).not.toHaveBeenCalled();
      await waitFor(() => expect(screenText()).toContain('Yoel Pérez'));
      expect([server.companies.length, server.fleets.length, names()]).toEqual([1, 1, ['Yoel Pérez']]);
    });

    it('one that failed can be corrected, and the corrected one is the one there', async () => {
      server.fail.add('request');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(server.companies).toHaveLength(0);
      expect(new Set(readOnly())).toEqual(new Set([false]));
      await typeInto(getField(fleet('add_driver_name')), 'Yoel Corregido');
      await typeInto(getField(fleet('request_fleet_name')), 'TaxiHabana Este');
      await send();
      await sentWhole();
      expect(names()).toEqual(['Yoel Corregido']);
      expect([...server.companies, ...server.fleets].map((row) => row.name)).toEqual(['TaxiHabana Este', 'TaxiHabana Este']);
    });

    it('one that had arrived, corrected and sent again, stays as it arrived, and the app says so and shows it', async () => {
      server.lose.request = 2;
      await open();
      await fill('TaxiHabana');
      await send();
      await failed(1);
      await typeInto(getField(fleet('add_driver_name')), 'Yoel Corregido');
      await send();
      await failed(2);
      expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), fleet('error_already_sent'));
      await sentWhole();
      await waitFor(() => expect(screenText()).toContain('Yoel Pérez'));
      expect([server.companies.length, names()]).toEqual([1, ['Yoel Pérez']]);
    });

    it('the id is in the phone before the first send, the same on every try, and gone once it was sent', async () => {
      server.fail.add('request');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed(1);
      const id = await stored();
      expect(id).toMatch(UUID);
      server.lose.request = 1;
      await send();
      await sentWhole();
      expect(sentIds()).toEqual([id, id, id]);
      expect(server.storedAtSend).toEqual([1, 2, 3].map(() => JSON.stringify({ id, status: 'pending' })));
      await vi.waitFor(async () => expect(await stored()).toBeNull());
    });

    it('with the app closed before it knew, it opens on the fleet that arrived', async () => {
      server.lose.request = 2;
      const first = await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      await first.unmount();
      await renderScreen(Screen);
      await sentWhole();
      await waitFor(() => expect(screenText()).toContain('Yoel Pérez'));
    });

    it('is another one after TriciGo rejected it, also when the phone still had the id', async () => {
      server.lose.request = 2;
      const first = await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      await first.unmount();
      const id = await stored();
      server.companies = server.companies.map((c) => ({ ...c, status: 'rejected' }));

      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      expect(server.companies.map((c) => c.status)).toEqual(['pending', 'rejected']);
      expect(sentIds().slice(-2)[0]).toBe(id);
      expect(sentIds().slice(-1)[0]).not.toBe(id);
      expect(server.fleets).toHaveLength(2);
    });

    it("in the app's browser version the id stays after that, for a form still open in another tab", async () => {
      Object.assign(Platform, { OS: 'web' });
      installWebLocks();
      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      await flush();
      expect(await stored()).toBe(sentIds()[0]);
    });

    it('a phone that cannot keep the id sends nothing and says so', async () => {
      vi.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('disk full'));
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), tr('corporate.form_storage_failed', { ns: 'rider' }));
      expect(sentIds()).toEqual([]);
    });

    it('what was sent cannot change while it is being sent: it would be lost', async () => {
      await open();
      await fill('TaxiHabana');
      let go = () => {};
      server.held = new Promise((resolve) => { go = resolve; });
      // The press waits for the answers of the server, so it ends after them.
      getButton(fleet('request_submit')).click();
      await waitFor(() => expect(new Set(readOnly())).toEqual(new Set([true])));
      go();
      await sentWhole();
    });

    // Fourth round of the cross-review, R1-01: having drivers was taken for having been sent.
    it.each(['the same request', 'one sent with another id'])('a form that stayed open writes nothing over a fleet whose owner took its drivers out (%s)', async (which) => {
      await open();
      await fill('TaxiHabana');
      const id = '11111111-1111-4111-8111-111111111111';
      if (which === 'the same request') await AsyncStorage.setItem(STORED, JSON.stringify({ id, status: 'pending' }));
      sentElsewhere(id, 'TaxiHabana', 'Marta Ruiz');
      server.drivers = [];
      server.fleets = server.fleets.map((f) => ({ ...f, city: 'Matanzas' }));
      const before = structuredClone([server.companies, server.fleets]);

      await send();
      await failed();
      expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), fleet('error_already_sent'));
      await sentWhole();
      expect([server.companies, server.fleets]).toEqual(before);
      expect(names()).toEqual([]);
    });
  });

  describe('a driver of a fleet already sent (TG-18)', () => {
    const COMPANY = '00000000-0000-4000-8000-0000000c0900';
    const OTHER = '00000000-0000-4000-8000-0000000c0901';
    const MARTA: FakeDriver = { id: 'driver-rejected', fleet_id: 'fleet-1', driver_name: 'Marta Ruiz', driver_phone: '+5363334444', status: 'rejected' };
    const company = (id: string, name: string, status: string): FakeCompany => ({ id, name, status, created_by: OWNER, created_at: '2026-12-01T12:00:00Z' });
    const again = () => getButton(fleet('action.reinvite_for', { name: 'Marta Ruiz' }));

    beforeEach(() => {
      server.companies = [company(COMPANY, 'TaxiHabana', 'approved')];
      server.fleets = [{ id: 'fleet-1', corporate_account_id: COMPANY, name: 'TaxiHabana', city: 'La Habana', vehicle_types: ['moto_standard'], operating_zones: [], last_change: crypto.randomUUID() } as FakeFleet];
    });

    it.each(['failed', 'lost'])('a rename that failed, or whose answer was lost, and then goes back to the name of before, leaves that one in both (%s)', async (how) => {
      const save = async (name: string) => {
        await typeInto(getField(fleet('request_fleet_name')), name);
        await press(getButton(fleet('edit_save')));
      };
      await renderScreen(EditFleet);
      await waitFor(() => getField(fleet('request_fleet_name')));
      if (how === 'failed') server.fail.add('change');
      else server.lose.change = 2;
      await save('TaxiHabana Este');
      await waitFor(() => expect(screenText()).toContain(fleet('edit_failed')));
      await save('TaxiHabana');
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect([server.companies[0]!.name, server.fleets[0]!.name]).toEqual(['TaxiHabana', 'TaxiHabana']);
    });

    it('a form that stayed open takes what was changed from somewhere else, and keeps what was typed', async () => {
      await renderScreen(EditFleet);
      await waitFor(() => getField(fleet('request_fleet_name')));
      server.fleets = server.fleets.map((f) => ({ ...f, city: 'Matanzas', last_change: crypto.randomUUID() }));
      await typeInto(getField(fleet('request_fleet_name')), 'TaxiHabana Este');
      await press(getButton(fleet('edit_save')));
      await waitFor(() => expect(screenText()).toContain(fleet('error_changed')));
      expect(server.fleets[0]).toMatchObject({ name: 'TaxiHabana', city: 'Matanzas' });
      // Now the owner sees it.
      await waitFor(() => expect((getField(fleet('request_city')) as HTMLInputElement).value).toBe('Matanzas'));
      await press(getButton(fleet('edit_save')));
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect(server.fleets[0]).toMatchObject({ name: 'TaxiHabana Este', city: 'Matanzas' });
    });

    it('inviting a rejected one again changes nothing when it fails, and then it can be done', async () => {
      server.drivers = [MARTA];
      await renderScreen(Screen);
      await waitFor(again);
      server.fail.add('change');
      await press(again());
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'error', text1: fleet('error_action_failed') }));
      expect(server.drivers).toEqual([MARTA]);

      await press(again());
      await waitFor(() => expect(screenText()).toContain(fleet('member_status.pending_review')));
      expect(server.drivers).toEqual([expect.objectContaining({ fleet_id: 'fleet-1', driver_name: 'Marta Ruiz', status: 'pending_review' })]);
    });

    // Fourth round of the cross-review, R1-02.
    it('who could not be invited again in one fleet is not taken to another one', async () => {
      server.companies = [company(COMPANY, 'TaxiHabana', 'approved'), company(OTHER, 'Habana Motos', 'pending')];
      server.fleets = [...server.fleets, { id: 'fleet-2', corporate_account_id: OTHER, name: 'Habana Motos', last_change: crypto.randomUUID() }];
      server.drivers = [MARTA, { id: 'driver-other', fleet_id: 'fleet-2', driver_name: 'Raúl Soto', driver_phone: '+5355556666', status: 'pending_review' }];
      await renderScreen(Screen);
      await waitFor(again);
      server.fail.add('change');
      await press(again());
      await waitFor(() => expect(Toast.show).toHaveBeenCalledWith({ type: 'error', text1: fleet('error_action_failed') }));

      // TriciGo suspends that fleet and approves the other one, which is the one that shows now.
      server.companies = [company(COMPANY, 'TaxiHabana', 'suspended'), company(OTHER, 'Habana Motos', 'approved')];
      await refocusScreens();
      await waitFor(() => expect(screenText()).toContain('Raúl Soto'));
      expect(screenText()).not.toContain('Marta Ruiz');
      // And she is still where she was, to be invited from there.
      expect(server.drivers).toContainEqual(MARTA);
    });

    it('an invitation is one, however many times it is sent and with what corrections', async () => {
      setSearchParams({ fleetId: 'fleet-1', corporateAccountId: COMPANY });
      // The owner comes from the list, which reads the fleet.
      await fleetService.getFleetByOwner(OWNER);
      server.lose.change = 2;
      await renderScreen(AddDriver);
      await typeInto(getField(fleet('add_driver_name')), 'Yoel Pérez');
      await typeInto(getField(fleet('add_driver_phone')), '52345678');
      const add = () => press(getButton(fleet('add_driver')));
      await add();
      await waitFor(() => expect(screenText()).toContain(fleet('add_driver_failed')));
      // It had arrived. With another number it is still the same driver.
      expect(names()).toEqual(['Yoel Pérez']);
      await typeInto(getField(fleet('add_driver_phone')), '52345679');
      await add();
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect(server.drivers.map((d) => d.driver_phone)).toEqual(['+5352345679']);
    });
  });
}
