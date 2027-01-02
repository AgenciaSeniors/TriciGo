// A fleet in both apps (TG-18, the cross-review of PR #2229): one request is
// one company, whatever happens to its answers, and what the app confirms is
// what the server has, also when a try saved a part and the owner changed
// something before the next one.
//
// The server keeps what it is asked and can lose the answer. It registers a
// company the two ways it knows: with an id (00793: one id, one company) and
// without one (00601 and 00863: only an identical request within 10 minutes
// gets its company back).

import type { ComponentType } from 'react';
import { Alert, Platform } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flush, getButton, getByText, getField, press, renderScreen, screenText, typeInto, waitFor } from './dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse, type FakeRequest, type FakeSupabase } from './fakeSupabase';
import { tr } from './i18n';
import AsyncStorage from './stubs/async-storage';
import { refocusScreens, router, setSearchParams } from './stubs/expo-router';
import { installWebLocks, removeWebLocks } from './webLocks';

const OWNER = '00000000-0000-4000-8000-0000000f1ee7';
const PHONE = '+5351234567';
const STORED = `tricigo:fleet-request:${OWNER}`;
const KEYED = '/rest/v1/rpc/submit_corporate_client_request_keyed';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TEN_MINUTES = 10 * 60_000;

interface Registration {
  p_request_id?: string;
  p_name: string;
  p_contact_phone: string;
  p_contact_email: string | null;
  p_tax_id: string | null;
}
interface Company { id: string; name: string; status: string; tax_id: string | null; said: string; at: number; requestId: string | null }
interface Fleet { id: string; corporate_account_id: string; name: string; city?: string; vehicle_types?: string[]; operating_zones?: string[] }
interface Driver { id: string; fleet_id: string; driver_name: string; driver_phone: string; status: string }

const fleet = (key: string, options?: Record<string, unknown>) => tr(`fleet.${key}`, { ns: 'driver', ...options });
const timedOut = () => json({ message: 'The upstream server is timing out' }, { status: 504 });

function fleetServer() {
  let made = 0;
  const backend: FakeSupabase = installFakeSupabase();
  const server = {
    backend,
    /** Newest first, as the service asks for them. */
    companies: [] as Company[],
    fleets: [] as Fleet[],
    drivers: [] as Driver[],
    /** The next answer of these does not arrive: the server did what it was asked. */
    lose: new Set<'registration' | 'drivers'>(),
    /** The next time this is asked, the server does nothing and fails. */
    fail: new Set<'fleet' | 'drivers'>(),
    /** Everything waits for this. */
    held: undefined as Promise<void> | undefined,
    /** The line goes with the next answer about drivers that is lost or fails: they cannot be read either. */
    thenOffline: false,
    offline: false,
    /** What the phone had stored when each registration arrived. */
    storedAtSend: [] as (string | null)[],
  };
  const answer = (company: Company) => ({
    ...company, contact_phone: PHONE, contact_email: null, created_by: OWNER, commission_percent: null, suspended_reason: null,
  });
  const register = async (req: FakeRequest, before: (said: string) => Company | Response | undefined) => {
    server.storedAtSend.push(await AsyncStorage.getItem(STORED).catch(() => null));
    const { p_request_id: requestId = null, ...fields } = req.body as Registration;
    const said = JSON.stringify(fields);
    let company = before(said);
    if (company instanceof Response) return company;
    if (!company) {
      company = {
        id: `00000000-0000-4000-8000-0000000c0${100 + server.companies.length}`, name: fields.p_name, status: 'pending', tax_id: fields.p_tax_id,
        said, at: Date.now(), requestId,
      };
      server.companies = [company, ...server.companies];
    }
    return server.lose.delete('registration') ? timedOut() : json(answer(company));
  };

  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/get_my_fleet_memberships', () => json([]));
  backend.onPath('/rest/v1/rpc/register_corporate_account', (req) =>
    register(req, (said) => server.companies.find((c) => c.said === said && c.status === 'pending' && Date.now() - c.at < TEN_MINUTES)));
  backend.onPath(KEYED, (req) =>
    register(req, (said) => {
      const kept = server.companies.find((c) => c.requestId === (req.body as Registration).p_request_id);
      return !kept || kept.said === said
        ? kept
        : json({ code: 'P0001', message: 'Ya recibimos esta solicitud con otros datos.', details: 'corporate_request_key_conflict' }, { status: 400 });
    }));
  backend.onPath('/rest/v1/rpc/get_corporate_client_request_receipt', (req) => {
    const kept = server.companies.find((c) => c.requestId === (req.body as Registration).p_request_id);
    return json(kept ? { account_id: kept.id, status: kept.status, name: kept.name } : null);
  });
  backend.onPath('/rest/v1/corporate_accounts', (req) => {
    const id = new URL(req.path, 'https://screen-test.invalid').searchParams.get('id')?.slice('eq.'.length);
    if (req.method === 'PATCH') server.companies = server.companies.map((c) => (c.id === id ? { ...c, ...(req.body as Partial<Company>) } : c));
    return restRowsResponse(req, server.companies.filter((c) => !id || c.id === id).map(answer));
  });
  backend.onPath('/rest/v1/driver_fleets', async (req) => {
    await server.held;
    if (req.method === 'GET') return restRowsResponse(req, server.fleets);
    if (server.fail.delete('fleet')) return timedOut();
    if (req.method === 'PATCH') {
      server.fleets = server.fleets.map((f) => ({ ...f, ...(req.body as Partial<Fleet>) }));
      return restRowsResponse(req, server.fleets);
    }
    const asked = req.body as Omit<Fleet, 'id'>;
    const kept = server.fleets.find((f) => f.corporate_account_id === asked.corporate_account_id);
    const saved = { ...asked, id: kept?.id ?? `fleet-of-${asked.corporate_account_id}` };
    server.fleets = [...server.fleets.filter((f) => f.id !== saved.id), saved];
    return restRowsResponse(req, [saved]);
  });
  backend.onPath('/rest/v1/fleet_members', async (req) => {
    await server.held;
    if (server.offline) return timedOut();
    const wanted = (column: string) => new URL(req.path, 'https://screen-test.invalid').searchParams.get(column)?.replace(/^(eq\.|in\.\()|\)$/g, '');
    if (req.method === 'DELETE') {
      const gone = server.drivers.filter((d) => wanted('id')!.includes(d.id));
      server.drivers = server.drivers.filter((d) => !gone.includes(d));
      return restRowsResponse(req, gone);
    }
    if (req.method === 'POST') {
      const fails = server.fail.delete('drivers');
      // (fleet_id, driver_phone) is unique, and one that is there stays as it is.
      const fresh = fails ? [] : ([req.body].flat() as Omit<Driver, 'id'>[])
        .filter((row) => !server.drivers.some((d) => d.fleet_id === row.fleet_id && d.driver_phone === row.driver_phone))
        .map((row) => ({ ...row, id: `driver-${made++}`, added_at: '2026-12-20T12:00:00Z' }));
      server.drivers.push(...fresh);
      if (server.lose.delete('drivers') || fails) {
        server.offline = server.thenOffline;
        return timedOut();
      }
      return restRowsResponse(req, fresh);
    }
    return restRowsResponse(req, server.drivers.filter((d) => !wanted('fleet_id') || d.fleet_id === wanted('fleet_id')));
  });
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

  describe('a request for a fleet is one company (TG-18, F03)', () => {
    it('with the answer lost, also when the owner corrects it before trying again', async () => {
      server.lose.add('registration');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(server.companies).toHaveLength(1);
      expect(server.fleets).toHaveLength(0);

      await typeInto(getField(fleet('request_fleet_name')), 'TaxiHabana Este');
      await send();
      await sentWhole();
      expect(server.companies.map((c) => c.name)).toEqual(['TaxiHabana Este']);
      expect(server.fleets).toEqual([expect.objectContaining({ corporate_account_id: server.companies[0]!.id, name: 'TaxiHabana Este' })]);
      expect(server.drivers.map((d) => d.driver_name)).toEqual(['Yoel Pérez']);
    });

    it('the id is in the phone before the first send, the same on every try, and gone once it was sent whole', async () => {
      server.lose.add('registration');
      server.fail.add('fleet');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed(1);
      const id = await stored();
      expect(id).toMatch(UUID);
      await send();
      await failed(2);
      expect(await stored()).toBe(id);
      await send();
      await sentWhole();

      expect(server.storedAtSend).toEqual([1, 2, 3].map(() => JSON.stringify({ id, status: 'pending' })));
      const sent = server.backend.requests.filter((r) => r.path.startsWith(KEYED)).map((r) => (r.body as Registration).p_request_id);
      expect(sent).toEqual([id, id, id]);
      await vi.waitFor(async () => expect(await stored()).toBeNull());
      expect(server.companies).toHaveLength(1);
    });

    it.each([
      ['its answer was lost', () => server.lose.add('registration')],
      ['the company was made and the fleet was not', () => server.fail.add('fleet')],
    ])('with the app closed half way, when %s', async (_what, goesWrong) => {
      goesWrong();
      const first = await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      await first.unmount();
      // An hour later the server would not know an identical request either.
      server.companies = server.companies.map((c) => ({ ...c, at: c.at - 6 * TEN_MINUTES }));

      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      expect(server.companies).toHaveLength(1);
      expect(server.fleets).toHaveLength(1);
      await vi.waitFor(async () => expect(await stored()).toBeNull());
    });

    it('is another one after TriciGo rejected it, also when the phone still had the id', async () => {
      server.lose.add('registration');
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
      expect(server.companies[0]!.requestId).not.toBe(id);
      expect(server.fleets.map((f) => f.corporate_account_id)).toEqual([server.companies[0]!.id]);
    });

    it("in the app's browser version the id stays after that, for a form still open in another tab", async () => {
      Object.assign(Platform, { OS: 'web' });
      installWebLocks();
      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      await flush();
      expect(await stored()).toBe(server.companies[0]!.requestId);
    });

    it('a phone that cannot keep the id sends nothing and says so', async () => {
      vi.spyOn(AsyncStorage, 'setItem').mockRejectedValue(new Error('disk full'));
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(Alert.alert).toHaveBeenCalledWith(expect.any(String), tr('corporate.form_storage_failed', { ns: 'rider' }));
      expect(server.companies).toHaveLength(0);
      expect(server.backend.requests.every((r) => r.method === 'GET' || r.path.includes('get_my_fleet_memberships'))).toBe(true);
    });
  });

  const names = () => server.drivers.map((d) => d.driver_name);
  const readOnly = () => Array.from(document.querySelectorAll<HTMLInputElement>('input')).map((input) => input.readOnly);
  const lineIsBack = () => { server.offline = false; };

  describe('what it confirms is what the server has (TG-18, second round of the cross-review)', () => {
    it('with the answer to the drivers lost, the fleet tells that they arrived', async () => {
      server.lose.add('drivers');
      await open();
      await fill('TaxiHabana');
      await send();
      await sentWhole();
      expect(Alert.alert).not.toHaveBeenCalled();
      await waitFor(() => expect(screenText()).toContain('Yoel Pérez'));
    });

    it.each(['arrived', 'did not arrive'])('if nobody can tell, the form stays as it was sent until it is known (they %s)', async (what) => {
      (what === 'arrived' ? server.lose : server.fail).add('drivers');
      server.thenOffline = true;
      await open();
      await fill('TaxiHabana');
      await send();
      await failed(1);
      expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), fleet('error_unanswered'));
      expect(screenText()).toContain(fleet('error_unanswered'));
      expect(new Set(readOnly())).toEqual(new Set([true]));

      // Still without a line: it is as unknown as before.
      await send();
      await failed(2);
      expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), fleet('error_unanswered'));
      expect(new Set(readOnly())).toEqual(new Set([true]));

      lineIsBack();
      await send();
      await sentWhole();
      expect(names()).toEqual(['Yoel Pérez']);
      expect(server.companies).toHaveLength(1);
    });

    it('a driver that was not saved can be corrected, and the corrected one is the one there', async () => {
      server.fail.add('drivers');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(new Set(readOnly())).toEqual(new Set([false]));
      await typeInto(getField(fleet('add_driver_name')), 'Yoel Corregido');
      await typeInto(getField(fleet('request_fleet_name')), 'TaxiHabana Este');
      await send();
      await sentWhole();
      expect(names()).toEqual(['Yoel Corregido']);
      expect([...server.companies, ...server.fleets].map((row) => row.name)).toEqual(['TaxiHabana Este', 'TaxiHabana Este']);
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

    it('with half of it saved, the form stays when the person leaves the app and comes back', async () => {
      server.fail.add('drivers');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed();
      expect(server.fleets).toHaveLength(1);
      await refocusScreens();
      await flush();
      expect((getField(fleet('add_driver_name')) as HTMLInputElement).value).toBe('Yoel Pérez');
      await send();
      await sentWhole();
      expect(names()).toEqual(['Yoel Pérez']);
    });

    it('one that was sent from somewhere else meanwhile is not mixed with this one, and it shows', async () => {
      server.fail.add('fleet');
      await open();
      await fill('TaxiHabana');
      await send();
      await failed(1);
      const company = server.companies[0]!;
      server.fleets = [{ id: 'fleet-other', corporate_account_id: company.id, name: 'TaxiHabana' }];
      server.drivers = [{ id: 'driver-other', fleet_id: 'fleet-other', driver_name: 'Marta Ruiz', driver_phone: '+5363334444', status: 'pending_review' }];
      await send();
      await failed(2);
      expect(Alert.alert).toHaveBeenLastCalledWith(expect.any(String), fleet('error_already_sent'));
      await sentWhole();
      await waitFor(() => expect(screenText()).toContain('Marta Ruiz'));
      expect(names()).toEqual(['Marta Ruiz']);
    });
  });

  describe('a driver of a fleet already sent (TG-18, second round of the cross-review)', () => {
    const COMPANY = '00000000-0000-4000-8000-0000000c0900';
    const driver = (part: Partial<Driver>): Driver => ({ id: 'driver-rejected', fleet_id: 'fleet-1', driver_name: 'Marta Ruiz', driver_phone: '+5363334444', status: 'rejected', ...part });

    beforeEach(() => {
      server.companies = [{ id: COMPANY, name: 'TaxiHabana', status: 'approved', tax_id: null, said: '', at: Date.now(), requestId: null }];
      server.fleets = [{ id: 'fleet-1', corporate_account_id: COMPANY, name: 'TaxiHabana', city: 'La Habana', vehicle_types: ['moto_standard'], operating_zones: [] }];
    });

    it('a rename that stopped half way, and then goes back to the name of before, leaves that one in both', async () => {
      const save = async (name: string) => {
        await typeInto(getField(fleet('request_fleet_name')), name);
        await press(getButton(fleet('edit_save')));
      };
      await renderScreen(EditFleet);
      await waitFor(() => getField(fleet('request_fleet_name')));
      server.fail.add('fleet');
      await save('TaxiHabana Este');
      await waitFor(() => expect(screenText()).toContain(fleet('edit_failed')));
      await save('TaxiHabana');
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect([server.companies[0]!.name, server.fleets[0]!.name]).toEqual(['TaxiHabana', 'TaxiHabana']);
    });

    it.each(['invite', 'remove'])('stays in the list when inviting them again fails half way, to %s', async (then) => {
      server.drivers = [driver({})];
      server.fail.add('drivers');
      const again = () => getButton(fleet('action.reinvite_for', { name: 'Marta Ruiz' }));
      await renderScreen(Screen);
      await waitFor(again);
      await press(again());
      await waitFor(() => expect(server.drivers).toEqual([]));
      await refocusScreens();
      await flush();

      if (then === 'invite') {
        await press(again());
        await waitFor(() => expect(screenText()).toContain(fleet('member_status.pending_review')));
        expect(server.drivers).toEqual([expect.objectContaining({ driver_name: 'Marta Ruiz', status: 'pending_review' })]);
        return;
      }
      vi.mocked(Alert.alert).mockImplementationOnce((_title, _body, buttons) => { buttons?.find((b) => b.style === 'destructive')?.onPress?.(); });
      await press(getButton(fleet('action.remove_for', { name: 'Marta Ruiz' })));
      await waitFor(() => expect(screenText()).not.toContain('Marta Ruiz'));
    });

    it('if nobody can tell whether they were added, the fields stay as they were sent, and there is one', async () => {
      setSearchParams({ fleetId: 'fleet-1', corporateAccountId: COMPANY });
      server.lose.add('drivers');
      server.thenOffline = true;
      await renderScreen(AddDriver);
      await typeInto(getField(fleet('add_driver_name')), 'Yoel Pérez');
      await typeInto(getField(fleet('add_driver_phone')), '52345678');
      const add = () => getButton(fleet('add_driver'));
      for (let time = 0; time < 2; time++) {
        await press(add());
        await waitFor(() => expect(screenText()).toContain(fleet('error_unanswered')));
        expect(new Set(readOnly())).toEqual(new Set([true]));
      }
      lineIsBack();
      await press(add());
      await waitFor(() => expect(router.back).toHaveBeenCalled());
      expect(names()).toEqual(['Yoel Pérez']);
    });
  });
}
