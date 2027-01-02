import { describe, it, expect, vi, beforeEach } from 'vitest';

const api = vi.hoisted(() => ({
  registerAccount: vi.fn(),
  updateAccount: vi.fn(),
  submitClientRequest: vi.fn(),
  findClientRequestByKey: vi.fn(),
  submitFleetRequest: vi.fn(),
}));

// Mocked with a factory so the real Supabase client is never loaded.
vi.mock('../corporate.service', () => ({
  CORPORATE_REQUEST_KEY_CONFLICT: 'CORPORATE_REQUEST_KEY_CONFLICT',
  corporateService: {
    registerAccount: api.registerAccount,
    updateAccount: api.updateAccount,
    submitClientRequest: api.submitClientRequest,
    findClientRequestByKey: api.findClientRequestByKey,
  },
}));
vi.mock('../fleet.service', () => ({
  fleetService: { submitFleetRequest: api.submitFleetRequest },
}));

import { buildFleetRequest, createFleetRequestSubmission } from '../fleetRequestSubmission';

const OWNER = '00000000-0000-4000-8000-000000000011';
const ACCOUNT_1 = '00000000-0000-4000-8000-0000000000a1';
const ACCOUNT_2 = '00000000-0000-4000-8000-0000000000a2';

const accountRequest = { name: 'TaxiHabana', contact_phone: '+5351234567', created_by: OWNER };
const fleetRequest = {
  name: 'TaxiHabana',
  city: 'La Habana',
  vehicle_types: ['triciclo_basico'],
  members: [{ driver_name: 'Yoel Pérez', driver_phone: '+5351234567' }],
};

beforeEach(() => {
  vi.resetAllMocks();
  api.registerAccount.mockResolvedValue({ id: ACCOUNT_1 });
  api.updateAccount.mockResolvedValue(undefined);
  api.submitFleetRequest.mockResolvedValue({ fleet_id: 'fleet-1' });
});

describe('createFleetRequestSubmission', () => {
  it('creates the corporate account, then the fleet on it', async () => {
    await createFleetRequestSubmission().submit(accountRequest, fleetRequest);

    expect(api.registerAccount).toHaveBeenCalledTimes(1);
    expect(api.registerAccount).toHaveBeenCalledWith(accountRequest);
    expect(api.updateAccount).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('retries on the account it already created instead of creating another', async () => {
    api.submitFleetRequest.mockRejectedValueOnce(new Error('Fleet member insertion failed: connection failure'));
    const submission = createFleetRequestSubmission();

    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await submission.submit(accountRequest, fleetRequest);

    expect(api.registerAccount).toHaveBeenCalledTimes(1);
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(2);
    expect(api.submitFleetRequest).toHaveBeenLastCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('brings the account up to date with the form before the fleet step of a retry', async () => {
    // The hours are free text and the time column rejects "22h", so the fleet
    // step fails after the account exists; the owner then fixes the form.
    api.submitFleetRequest.mockRejectedValueOnce(new Error('invalid input syntax for type time: "22h"'));
    const submission = createFleetRequestSubmission();
    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('22h');

    await submission.submit(
      { ...accountRequest, name: 'Taxi Habana', contact_email: 'flota@taxihabana.cu' },
      { ...fleetRequest, name: 'Taxi Habana', city: 'Matanzas' },
    );

    expect(api.updateAccount).toHaveBeenCalledTimes(1);
    expect(api.updateAccount).toHaveBeenCalledWith(ACCOUNT_1, {
      name: 'Taxi Habana',
      contact_phone: '+5351234567',
      contact_email: 'flota@taxihabana.cu',
      tax_id: null,
    });
    expect(api.submitFleetRequest).toHaveBeenLastCalledWith({
      ...fleetRequest,
      name: 'Taxi Habana',
      city: 'Matanzas',
      corporate_account_id: ACCOUNT_1,
    });
    const updateOrder = api.updateAccount.mock.invocationCallOrder[0] ?? Infinity;
    const retryFleetOrder = api.submitFleetRequest.mock.invocationCallOrder[1] ?? -Infinity;
    expect(updateOrder).toBeLessThan(retryFleetOrder);
  });

  it('creates the account again when the first attempt to create it failed', async () => {
    api.registerAccount
      .mockRejectedValueOnce(new Error('connection failure'))
      .mockResolvedValueOnce({ id: ACCOUNT_2 });
    const submission = createFleetRequestSubmission();

    await expect(submission.submit(accountRequest, fleetRequest)).rejects.toThrow('connection failure');
    await submission.submit(accountRequest, fleetRequest);

    expect(api.registerAccount).toHaveBeenCalledTimes(2);
    expect(api.updateAccount).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_2 });
  });
});

// The web passes an id of its own (TG-18): a lost answer leaves nobody knowing the account.
describe('createFleetRequestSubmission with a request id', () => {
  const ID_1 = '00000000-0000-4000-8000-0000000000d1';
  const ID_2 = '00000000-0000-4000-8000-0000000000d2';
  const conflict = Object.assign(new Error('other data'), { code: 'CORPORATE_REQUEST_KEY_CONFLICT' });
  let id: string;
  const requestId = { current: () => id, renew: () => (id = ID_2) };
  const kept = { id: ACCOUNT_1, status: 'pending', name: 'TaxiHabana', contact_phone: '+5351234567', contact_email: null, tax_id: null };

  beforeEach(() => {
    id = ID_1;
    api.submitClientRequest.mockResolvedValue(kept);
  });

  it('registers the company with that id, and says which one it is', async () => {
    const submission = createFleetRequestSubmission(requestId);
    expect(submission.accountId).toBeNull();
    expect(await submission.submit(accountRequest, fleetRequest)).toBe(ACCOUNT_1);

    expect(submission.accountId).toBe(ACCOUNT_1);
    expect(api.submitClientRequest).toHaveBeenCalledWith({ ...accountRequest, request_id: ID_1 });
    expect(api.registerAccount).not.toHaveBeenCalled();
    expect(api.updateAccount).not.toHaveBeenCalled();
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('with other data than the first try, uses the company that one left and corrects it', async () => {
    api.submitClientRequest.mockRejectedValue(conflict);
    api.findClientRequestByKey.mockResolvedValue({ account_id: ACCOUNT_1, status: 'pending', name: 'TaxiHabana' });
    await createFleetRequestSubmission(requestId).submit({ ...accountRequest, name: 'Taxi Habana' }, fleetRequest);

    expect(api.findClientRequestByKey).toHaveBeenCalledWith(ID_1);
    expect(api.updateAccount).toHaveBeenCalledWith(ACCOUNT_1, expect.objectContaining({ name: 'Taxi Habana' }));
    expect(api.submitFleetRequest).toHaveBeenCalledWith({ ...fleetRequest, corporate_account_id: ACCOUNT_1 });
  });

  it('corrects the company also when the server answers what the first try said and it changed since', async () => {
    api.submitClientRequest.mockResolvedValue({ ...kept, name: 'Taxi Habana', tax_id: '123' });
    await createFleetRequestSubmission(requestId).submit(accountRequest, fleetRequest);
    expect(api.updateAccount).toHaveBeenCalledWith(ACCOUNT_1, expect.objectContaining({ name: 'TaxiHabana', tax_id: null }));
  });

  it('is another request once TriciGo rejected the one of that id', async () => {
    api.submitClientRequest.mockResolvedValueOnce({ ...kept, status: 'rejected' }).mockResolvedValueOnce({ ...kept, id: ACCOUNT_2 });
    expect(await createFleetRequestSubmission(requestId).submit(accountRequest, fleetRequest)).toBe(ACCOUNT_2);
    expect(api.submitClientRequest.mock.calls.map(([sent]) => sent.request_id)).toEqual([ID_1, ID_2]);
    expect(api.submitFleetRequest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['a lost answer', new Error('connection failure')],
    ['a conflict nobody can explain', conflict],
  ])('with %s saves no fleet and registers nothing without an id', async (_what, error) => {
    api.submitClientRequest.mockRejectedValue(error);
    api.findClientRequestByKey.mockResolvedValue(null);
    await expect(createFleetRequestSubmission(requestId).submit(accountRequest, fleetRequest)).rejects.toBe(error);
    expect(api.submitFleetRequest).not.toHaveBeenCalled();
    expect(api.registerAccount).not.toHaveBeenCalled();
    expect(id).toBe(ID_1);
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
