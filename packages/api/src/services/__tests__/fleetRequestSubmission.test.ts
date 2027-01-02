import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => ({ submitFleetRequest: vi.fn() }));
// Mocked with a factory so the real Supabase client is never loaded.
vi.mock('../fleet.service', () => ({ fleetService: { submitFleetRequest: api.submitFleetRequest } }));

import { processLock } from '../corporate-request-key';
import { buildFleetRequest, createFleetRequestSubmission } from '../fleetRequestSubmission';

const OWNER = '00000000-0000-4000-8000-000000000011';
const OTHER_OWNER = '00000000-0000-4000-8000-000000000012';
const ACCOUNT_1 = '00000000-0000-4000-8000-0000000000a1';
const AT = `tricigo:fleet-request:${OWNER}`;

const accountRequest = { name: 'TaxiHabana', contact_phone: '+5351234567', created_by: OWNER };
const fleetRequest = {
  name: 'TaxiHabana',
  city: 'La Habana',
  vehicle_types: ['triciclo_basico'],
  members: [{ driver_name: 'Yoel Pérez', driver_phone: '+5351234567' }],
};
const sent = { status: 'sent', account_id: ACCOUNT_1 };

/** What the phone has stored: it outlives the form, and the app. */
let phone: Map<string, string>;
const store = {
  getItem: async (key: string) => phone.get(key) ?? null,
  setItem: async (key: string, value: string) => void phone.set(key, value),
  removeItem: async (key: string) => void phone.delete(key),
};
const openForm = (on: Partial<typeof store> = {}) => createFleetRequestSubmission({ ...store, ...on }, processLock());
const storedId = (key = AT) => (phone.has(key) ? (JSON.parse(phone.get(key)!) as { id: string }).id : null);
const sentIds = () => api.submitFleetRequest.mock.calls.map(([id]) => id as string);

beforeEach(() => {
  vi.resetAllMocks();
  phone = new Map();
  api.submitFleetRequest.mockResolvedValue(sent);
});

describe('createFleetRequestSubmission', () => {
  it('sends the whole request with an id that was stored before, and says which company it is', async () => {
    let before: string | null = null;
    api.submitFleetRequest.mockImplementation(async () => {
      before = storedId();
      return sent;
    });
    expect(await openForm().submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);
    expect(api.submitFleetRequest.mock.calls).toEqual([[before, accountRequest, fleetRequest]]);
  });

  it('sends the same id on every try, also from a form opened after the app was closed', async () => {
    api.submitFleetRequest.mockRejectedValueOnce(new Error('connection failure')).mockRejectedValueOnce(new Error('connection failure'));
    const submission = openForm();
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await openForm().submit(accountRequest, fleetRequest);
    expect(new Set(sentIds()).size).toBe(1);
    expect(sentIds()).toHaveLength(3);
  });

  it('two taps at once are one request', async () => {
    const submission = openForm();
    await Promise.all([submission.submit(accountRequest, fleetRequest), submission.submit(accountRequest, fleetRequest)]);
    expect(sentIds()).toHaveLength(1);
  });

  it('one that had arrived with other data is not confirmed', async () => {
    api.submitFleetRequest.mockResolvedValue({ status: 'sent_before', account_id: ACCOUNT_1 });
    await expect(openForm().submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code: 'FLEET_REQUEST_ALREADY_SENT' });
    expect(sentIds()).toHaveLength(1);
  });

  it('a session that changed while the form was filled is said as such', async () => {
    api.submitFleetRequest.mockRejectedValue({ code: '42501', message: 'Tu sesión cambió', details: 'corporate_request_session_changed' });
    await expect(openForm().submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code: 'CORPORATE_REQUEST_SESSION_CHANGED' });
  });

  it('the form keeps its id when the phone loses the stored one', async () => {
    api.submitFleetRequest.mockRejectedValueOnce(new Error('connection failure'));
    const submission = openForm();
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    phone.clear();
    await submission.submit(accountRequest, fleetRequest);
    expect(new Set(sentIds()).size).toBe(1);
    expect(storedId()).toBe(sentIds()[0]);
  });

  it('is another request for another account of the same phone', async () => {
    await openForm().submit(accountRequest, fleetRequest);
    await openForm().submit({ ...accountRequest, created_by: OTHER_OWNER }, fleetRequest);
    expect(new Set(sentIds()).size).toBe(2);
    expect(storedId(`tricigo:fleet-request:${OTHER_OWNER}`)).toBe(sentIds()[1]);
  });

  it('is another request once TriciGo rejected the one of that id', async () => {
    api.submitFleetRequest.mockResolvedValueOnce({ status: 'over' });
    const submission = openForm();
    expect(await submission.submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);
    expect(new Set(sentIds()).size).toBe(2);
    expect(storedId()).toBe(sentIds()[1]);
    await submission.submit(accountRequest, fleetRequest);
    expect(sentIds()[2]).toBe(sentIds()[1]);
  });

  it('after a rejection, joins the request that another tab already sent', async () => {
    await openForm().submit(accountRequest, fleetRequest);
    const fromTheOtherTab = '00000000-0000-4000-8000-0000000000d2';
    api.submitFleetRequest.mockImplementationOnce(async () => {
      phone.set(AT, JSON.stringify({ id: fromTheOtherTab, status: 'pending' }));
      return { status: 'over' };
    });
    await openForm().submit(accountRequest, fleetRequest);
    expect(sentIds().at(-1)).toBe(fromTheOtherTab);
    expect(storedId()).toBe(fromTheOtherTab);
  });

  it('and when that one was rejected too, it is a new one', async () => {
    const fromTheOtherTab = '00000000-0000-4000-8000-0000000000d2';
    api.submitFleetRequest
      .mockImplementationOnce(async () => {
        phone.set(AT, JSON.stringify({ id: fromTheOtherTab, status: 'pending' }));
        return { status: 'over' };
      })
      .mockResolvedValueOnce({ status: 'over' });
    expect(await openForm().submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);
    expect(sentIds()[1]).toBe(fromTheOtherTab);
    expect(new Set(sentIds()).size).toBe(3);
  });

  it.each([
    ['cannot store it', 'CORPORATE_REQUEST_KEY_STORAGE_FAILED', { setItem: async () => { throw new Error('disk full'); } }],
    ['cannot read what it has', 'CORPORATE_REQUEST_KEY_STORAGE_FAILED', { getItem: async () => { throw new Error('unreadable'); } }],
    ['has something that is not an id', 'CORPORATE_REQUEST_KEY_CORRUPT', { getItem: async () => 'nonsense' }],
  ])('a phone that %s sends nothing', async (_what, code, on) => {
    await expect(openForm(on).submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code });
    expect(sentIds()).toEqual([]);
  });

  it('a new id that cannot be stored does not go out after a rejection', async () => {
    await openForm().submit(accountRequest, fleetRequest);
    api.submitFleetRequest.mockClear();
    api.submitFleetRequest.mockResolvedValue({ status: 'over' });
    const full = { setItem: async () => { throw new Error('disk full'); } };
    await expect(openForm(full).submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code: 'CORPORATE_REQUEST_KEY_STORAGE_FAILED' });
    expect(sentIds()).toHaveLength(1);
  });

  it('forgets its id once it was sent, and only its own', async () => {
    const submission = openForm();
    await submission.forget(OWNER);
    await submission.submit(accountRequest, fleetRequest);
    expect(storedId()).not.toBeNull();
    await submission.forget(OWNER);
    expect(phone.size).toBe(0);

    await openForm().submit(accountRequest, fleetRequest);
    expect(new Set(sentIds()).size).toBe(2);
    await submission.forget(OWNER);
    expect(storedId()).toBe(sentIds()[1]);
  });
});

describe('buildFleetRequest', () => {
  // What the form holds when the owner taps "Enviar solicitud de flota".
  const form = {
    ownerUserId: OWNER,
    ownerPhone: '+5351234567',
    fleetName: '  TaxiHabana ',
    taxId: '',
    city: '  La Habana ',
    responsibleName: ' Ana Díaz ',
    responsibleEmail: '',
    vehicleTypes: ['triciclo_basico', 'moto_standard'],
    vehicleCount: '12',
    zones: 'Vedado, Habana Vieja, ,Miramar',
    hoursStart: '06:00',
    hoursEnd: '22:00',
    ridesPerDay: '8',
    members: [
      {
        driver_name: ' Yoel Pérez ',
        driver_phone: ' +5351234567 ',
        driver_email: '',
        driver_license_number: 'L-123',
        driver_id_number: '',
      },
    ],
  };

  it('sends the city the owner typed with the fleet', () => {
    // The form requires it, and it used to be dropped on submit.
    expect(buildFleetRequest(form).fleet.city).toBe('La Habana');
  });

  it('builds the account and the fleet from every field of the form', () => {
    expect(buildFleetRequest(form)).toEqual({
      account: {
        name: 'TaxiHabana',
        contact_phone: '+5351234567',
        contact_email: undefined,
        tax_id: undefined,
        created_by: OWNER,
      },
      fleet: {
        name: 'TaxiHabana',
        city: 'La Habana',
        vehicle_count_estimate: 12,
        vehicle_types: ['triciclo_basico', 'moto_standard'],
        operating_zones: ['Vedado', 'Habana Vieja', 'Miramar'],
        estimated_rides_per_day_per_vehicle: 8,
        operating_hours_start: '06:00',
        operating_hours_end: '22:00',
        notes: 'Responsable: Ana Díaz',
        members: [
          {
            driver_name: 'Yoel Pérez',
            driver_phone: '+5351234567',
            driver_email: undefined,
            driver_license_number: 'L-123',
            driver_id_number: undefined,
          },
        ],
      },
    });
  });

  it('saves each number in E.164, the format a driver links by', () => {
    // A number saved as the owner typed it never matched the account of the
    // driver who signed up with it.
    const { fleet } = buildFleetRequest({
      ...form,
      members: [
        { driver_name: 'Yoel Pérez', driver_phone: '52345678' },
        { driver_name: 'Ana Díaz', driver_phone: ' +53 6323 4567 ' },
        { driver_name: 'Luis Gómez', driver_phone: '5234-5679' },
      ],
    });

    expect(fleet.members.map((m) => m.driver_phone)).toEqual(['+5352345678', '+5363234567', '+5352345679']);
  });

  it('leaves out the optional fields the owner did not fill in', () => {
    const { account, fleet } = buildFleetRequest({
      ...form,
      responsibleName: '  ',
      vehicleCount: '',
      zones: '',
      hoursStart: ' ',
      hoursEnd: '',
      ridesPerDay: '',
    });

    expect(account.contact_email).toBeUndefined();
    expect(fleet).toMatchObject({ operating_zones: [] });
    expect(fleet.notes).toBeUndefined();
    expect(fleet.vehicle_count_estimate).toBeUndefined();
    expect(fleet.estimated_rides_per_day_per_vehicle).toBeUndefined();
    expect(fleet.operating_hours_start).toBeUndefined();
    expect(fleet.operating_hours_end).toBeUndefined();
  });
});
