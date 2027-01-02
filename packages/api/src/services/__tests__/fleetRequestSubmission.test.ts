import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => ({
  updateAccount: vi.fn(),
  submitClientRequest: vi.fn(),
  findClientRequestByKey: vi.fn(),
  submitFleetRequest: vi.fn(),
  hasDrivers: vi.fn(),
}));

// Mocked with a factory so the real Supabase client is never loaded.
vi.mock('../corporate.service', () => ({
  CORPORATE_REQUEST_KEY_CONFLICT: 'CORPORATE_REQUEST_KEY_CONFLICT',
  corporateService: {
    updateAccount: api.updateAccount,
    submitClientRequest: api.submitClientRequest,
    findClientRequestByKey: api.findClientRequestByKey,
  },
}));
vi.mock('../fleet.service', () => ({
  fleetService: { submitFleetRequest: api.submitFleetRequest, hasDrivers: api.hasDrivers },
}));

import { processLock } from '../corporate-request-key';
import { buildFleetRequest, createFleetRequestSubmission } from '../fleetRequestSubmission';

const OWNER = '00000000-0000-4000-8000-000000000011';
const OTHER_OWNER = '00000000-0000-4000-8000-000000000012';
const ACCOUNT_1 = '00000000-0000-4000-8000-0000000000a1';
const ACCOUNT_2 = '00000000-0000-4000-8000-0000000000a2';
const AT = `tricigo:fleet-request:${OWNER}`;

const accountRequest = { name: 'TaxiHabana', contact_phone: '+5351234567', created_by: OWNER };
const fleetRequest = {
  name: 'TaxiHabana',
  city: 'La Habana',
  vehicle_types: ['triciclo_basico'],
  members: [{ driver_name: 'Yoel Pérez', driver_phone: '+5351234567' }],
};
const conflict = Object.assign(new Error('other data'), { code: 'CORPORATE_REQUEST_KEY_CONFLICT' });
const kept = { id: ACCOUNT_1, status: 'pending', name: 'TaxiHabana', contact_phone: '+5351234567', contact_email: null, tax_id: null };

/** What the phone has stored: it outlives the form, and the app. */
let phone: Map<string, string>;
const store = {
  getItem: async (key: string) => phone.get(key) ?? null,
  setItem: async (key: string, value: string) => void phone.set(key, value),
  removeItem: async (key: string) => void phone.delete(key),
};
const openForm = (on: Partial<typeof store> = {}) => createFleetRequestSubmission({ ...store, ...on }, processLock());
const storedId = (key = AT) => (phone.has(key) ? (JSON.parse(phone.get(key)!) as { id: string }).id : null);
const sentIds = () => api.submitClientRequest.mock.calls.map(([sent]) => (sent as { request_id: string }).request_id);

beforeEach(() => {
  vi.resetAllMocks();
  phone = new Map();
  api.submitClientRequest.mockResolvedValue(kept);
  api.updateAccount.mockResolvedValue(undefined);
  api.submitFleetRequest.mockResolvedValue({ fleet_id: 'fleet-1' });
  api.hasDrivers.mockResolvedValue(false);
});

describe('createFleetRequestSubmission', () => {
  it('registers the company with an id, then the fleet on it, and says which company it is', async () => {
    const submission = openForm();
    expect(submission.accountId).toBeNull();
    expect(await submission.submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);

    expect(submission.accountId).toBe(ACCOUNT_1);
    expect(api.submitClientRequest).toHaveBeenCalledTimes(1);
    expect(api.submitClientRequest).toHaveBeenCalledWith({ ...accountRequest, request_id: storedId() });
    expect(api.updateAccount).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('has the id stored before the first send', async () => {
    let before: string | null = null;
    api.submitClientRequest.mockImplementation(async () => {
      before = storedId();
      return kept;
    });
    await openForm().submit(accountRequest, fleetRequest);
    expect(before).toBe(sentIds()[0]);
  });

  it('sends the same id on every try, also from a form opened after the app was closed', async () => {
    api.submitClientRequest.mockRejectedValueOnce(new Error('connection failure'));
    api.submitFleetRequest.mockRejectedValueOnce(new Error('connection failure'));
    const submission = openForm();
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await openForm().submit(accountRequest, fleetRequest);

    expect(new Set(sentIds()).size).toBe(1);
    expect(sentIds()).toHaveLength(3);
    expect(api.submitFleetRequest).toHaveBeenLastCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('two taps at once are one request', async () => {
    const submission = openForm();
    await Promise.all([submission.submit(accountRequest, fleetRequest), submission.submit(accountRequest, fleetRequest)]);
    expect(sentIds()).toHaveLength(1);
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);
  });

  it('two forms that send at the same time go one after the other: only one sends its drivers', async () => {
    // Writing takes a while, and only then are the drivers there.
    api.submitFleetRequest.mockImplementation(async () => {
      await new Promise((resolve) => { setTimeout(resolve, 20); });
      api.hasDrivers.mockResolvedValue(true);
      return { fleet_id: 'fleet-1' };
    });
    const both = await Promise.allSettled([openForm().submit(accountRequest, fleetRequest), openForm().submit(accountRequest, fleetRequest)]);
    expect(both).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected', reason: { code: 'FLEET_REQUEST_ALREADY_SENT' } }]);
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);
  });

  it('one that was sent whole from another form is not written over, and it says so', async () => {
    api.hasDrivers.mockResolvedValue(true);
    api.submitClientRequest.mockResolvedValue({ ...kept, name: 'Taxi Habana' });
    const submission = openForm();
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code: 'FLEET_REQUEST_ALREADY_SENT' });
    expect(api.hasDrivers).toHaveBeenCalledWith(ACCOUNT_1);
    expect(api.updateAccount).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).not.toHaveBeenCalled();
    // It is not the fleet of this form.
    expect(submission.accountId).toBeNull();
  });

  describe('when nobody knows whether the drivers arrived', () => {
    const answerLost = Object.assign(new Error('lost'), { code: 'FLEET_ANSWER_LOST' });
    const half = async () => {
      api.submitFleetRequest.mockRejectedValueOnce(answerLost);
      const submission = openForm();
      expect(submission.unanswered).toBe(false);
      await expect(submission.submit(accountRequest, fleetRequest)).rejects.toBe(answerLost);
      expect(submission.unanswered).toBe(true);
      return submission;
    };

    it('the same request, found there, is the one that was sent', async () => {
      const submission = await half();
      api.hasDrivers.mockResolvedValue(true);
      expect(await submission.submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);
      expect(submission.unanswered).toBe(false);
      expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);
    });

    it('a request with changes is not confirmed: what is there is the first one', async () => {
      const submission = await half();
      api.hasDrivers.mockResolvedValue(true);
      const changed = { ...fleetRequest, members: [{ ...fleetRequest.members[0]!, driver_name: 'Yoel Díaz' }] };
      await expect(submission.submit(accountRequest, changed)).rejects.toMatchObject({ code: 'FLEET_REQUEST_ALREADY_SENT' });
    });

    it('if they had not arrived, it is sent', async () => {
      const submission = await half();
      await submission.submit(accountRequest, fleetRequest);
      expect(api.submitFleetRequest).toHaveBeenCalledTimes(2);
      expect(submission.unanswered).toBe(false);
    });

    it.each(['submitClientRequest', 'hasDrivers'] as const)('a try that could not ask (%s) leaves it as unknown', async (call) => {
      const submission = await half();
      api[call].mockRejectedValueOnce(new Error('offline'));
      await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('offline');
      expect(submission.unanswered).toBe(true);
    });
  });

  it('the form keeps its id when the phone loses the stored one', async () => {
    api.submitClientRequest.mockRejectedValueOnce(new Error('connection failure'));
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

  it('with other data than the first try, uses the company that one left and corrects it, before the fleet', async () => {
    api.submitClientRequest.mockRejectedValue(conflict);
    api.findClientRequestByKey.mockResolvedValue({ account_id: ACCOUNT_1, status: 'pending', name: 'TaxiHabana' });
    await openForm().submit({ ...accountRequest, name: 'Taxi Habana', contact_email: 'flota@taxihabana.cu' }, { ...fleetRequest, city: 'Matanzas' });

    expect(api.findClientRequestByKey).toHaveBeenCalledWith(sentIds()[0]);
    expect(api.updateAccount).toHaveBeenCalledTimes(1);
    expect(api.updateAccount).toHaveBeenCalledWith(ACCOUNT_1, {
      name: 'Taxi Habana',
      contact_phone: '+5351234567',
      contact_email: 'flota@taxihabana.cu',
      tax_id: null,
    });
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, city: 'Matanzas', corporate_account_id: ACCOUNT_1 });
    expect(api.updateAccount.mock.invocationCallOrder[0]!).toBeLessThan(api.submitFleetRequest.mock.invocationCallOrder[0]!);
  });

  it('corrects the company also when the server answers what the first try said and it changed since', async () => {
    api.submitClientRequest.mockResolvedValue({ ...kept, name: 'Taxi Habana', tax_id: '123' });
    await openForm().submit(accountRequest, fleetRequest);
    expect(api.updateAccount).toHaveBeenCalledWith(ACCOUNT_1, expect.objectContaining({ name: 'TaxiHabana', tax_id: null }));
  });

  it('is another request once TriciGo rejected the one of that id', async () => {
    api.submitClientRequest.mockResolvedValueOnce({ ...kept, status: 'rejected' }).mockResolvedValueOnce({ ...kept, id: ACCOUNT_2 });
    const submission = openForm();
    expect(await submission.submit(accountRequest, fleetRequest)).toBe(ACCOUNT_2);
    expect(new Set(sentIds()).size).toBe(2);
    expect(storedId()).toBe(sentIds()[1]);
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);

    await submission.submit(accountRequest, fleetRequest);
    expect(sentIds()[2]).toBe(sentIds()[1]);
  });

  it('after a rejection, joins the request that another tab already sent', async () => {
    await openForm().submit(accountRequest, fleetRequest);
    const fromTheOtherTab = '00000000-0000-4000-8000-0000000000d2';
    const submission = openForm();
    api.submitClientRequest.mockImplementationOnce(async () => {
      phone.set(AT, JSON.stringify({ id: fromTheOtherTab, status: 'pending' }));
      return { ...kept, status: 'rejected' };
    });
    await submission.submit(accountRequest, fleetRequest);
    expect(sentIds().at(-1)).toBe(fromTheOtherTab);
    expect(storedId()).toBe(fromTheOtherTab);
  });

  it.each([
    ['a lost answer', new Error('connection failure')],
    ['a conflict nobody can explain', conflict],
  ])('with %s saves no fleet, and the id stays', async (_what, error) => {
    api.submitClientRequest.mockRejectedValue(error);
    api.findClientRequestByKey.mockResolvedValue(null);
    await expect(openForm().submit(accountRequest, fleetRequest)).rejects.toBe(error);
    expect(api.submitFleetRequest).not.toHaveBeenCalled();
    expect(storedId()).toBe(sentIds()[0]);
  });

  it.each([
    ['cannot store it', 'CORPORATE_REQUEST_KEY_STORAGE_FAILED', { setItem: async () => { throw new Error('disk full'); } }],
    ['cannot read what it has', 'CORPORATE_REQUEST_KEY_STORAGE_FAILED', { getItem: async () => { throw new Error('unreadable'); } }],
    ['has something that is not an id', 'CORPORATE_REQUEST_KEY_CORRUPT', { getItem: async () => 'nonsense' }],
  ])('a phone that %s sends nothing', async (_what, code, on) => {
    await expect(openForm(on).submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code });
    expect(api.submitClientRequest).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).not.toHaveBeenCalled();
  });

  it('a new id that cannot be stored does not go out after a rejection', async () => {
    await openForm().submit(accountRequest, fleetRequest);
    api.submitClientRequest.mockClear();
    api.submitFleetRequest.mockClear();
    api.submitClientRequest.mockResolvedValue({ ...kept, status: 'rejected' });
    const full = { setItem: async () => { throw new Error('disk full'); } };
    await expect(openForm(full).submit(accountRequest, fleetRequest)).rejects.toMatchObject({ code: 'CORPORATE_REQUEST_KEY_STORAGE_FAILED' });
    expect(sentIds()).toHaveLength(1);
    expect(api.submitFleetRequest).not.toHaveBeenCalled();
  });

  it('forgets its id once it was sent whole, and only its own', async () => {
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
