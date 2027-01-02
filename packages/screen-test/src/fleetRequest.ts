// The request for a fleet in both apps (TG-18, F03 of the cross-review of
// PR #2229): one request is one company, whatever happens to its answers.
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
interface Fleet { id: string; corporate_account_id: string; name: string }

const fleet = (key: string, options?: Record<string, unknown>) => tr(`fleet.${key}`, { ns: 'driver', ...options });
const timedOut = () => json({ message: 'The upstream server is timing out' }, { status: 504 });

function fleetServer() {
  const backend: FakeSupabase = installFakeSupabase();
  const server = {
    backend,
    /** Newest first, as the service asks for them. */
    companies: [] as Company[],
    fleets: [] as Fleet[],
    drivers: [] as { fleet_id: string; driver_name: string }[],
    /** The next answer of these does not arrive: the server did what it was asked. */
    lose: new Set<'registration'>(),
    /** The next time this is asked, the server does nothing and fails. */
    fail: new Set<'fleet'>(),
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
  backend.onPath('/rest/v1/driver_fleets', (req) => {
    if (req.method !== 'POST') return restRowsResponse(req, server.fleets);
    if (server.fail.delete('fleet')) return timedOut();
    const asked = req.body as Omit<Fleet, 'id'>;
    const kept = server.fleets.find((f) => f.corporate_account_id === asked.corporate_account_id);
    const saved = { ...asked, id: kept?.id ?? `fleet-of-${asked.corporate_account_id}` };
    server.fleets = [...server.fleets.filter((f) => f.id !== saved.id), saved];
    return restRowsResponse(req, [saved]);
  });
  backend.onPath('/rest/v1/fleet_members', (req) => {
    if (req.method === 'POST') server.drivers.push(...(req.body as { fleet_id: string; driver_name: string }[]));
    return restRowsResponse(req, server.drivers.map((d, i) => ({ ...d, id: `driver-${i}`, added_at: '2026-12-20T12:00:00Z' })));
  });
  return server;
}

/** `Screen` is the app's route, and `signIn` puts the person in the app's stores. */
export function fleetRequestCases(Screen: ComponentType, signIn: (user: { id: string; phone: string }) => void): void {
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
}
