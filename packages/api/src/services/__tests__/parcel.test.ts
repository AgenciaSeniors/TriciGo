import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.fn();
vi.mock('../../client', () => ({ getSupabaseClient: () => ({ rpc }) }));

import { parcelRefusal, parcelService } from '../parcel.service';
import { NetworkError } from '../../errors';

const RIDE = '33333333-3333-4333-8333-333333333333';
const ROW = {
  ride_id: RIDE, kind: 'delivery', state: 'at_door', wait_left_s: 214, failed_contacts: 1, contacts_needed: 2, instructions: null, driver_share_cup: 850,
};
beforeEach(() => { rpc.mockReset().mockResolvedValue({ data: ROW, error: null }); });

describe('parcelService (contract of 25 December, TG-447)', () => {
  it('sends what the contract says, and gives back the state', async () => {
    const here = { latitude: 23.13, longitude: -82.35 };
    expect(await parcelService.get(RIDE)).toEqual(ROW);
    expect(await parcelService.startAbsence(RIDE, here)).toEqual(ROW);
    await parcelService.startAbsence(RIDE, null);
    await parcelService.logFailedContact(RIDE, 'a1');
    await parcelService.report(RIDE, 'cannot_continue', '  Se rompió la moto ', here);
    await parcelService.report(RIDE, 'nobody_there', null, here);
    expect(rpc.mock.calls).toEqual([
      ['get_driver_parcel', { p_ride_id: RIDE }],
      ['driver_start_absence', { p_ride_id: RIDE, p_lat: 23.13, p_lng: -82.35 }],
      ['driver_start_absence', { p_ride_id: RIDE, p_lat: null, p_lng: null }],
      ['driver_log_failed_contact', { p_ride_id: RIDE, p_attempt_id: 'a1' }],
      ['driver_report_parcel', { p_ride_id: RIDE, p_reason: 'cannot_continue', p_note: 'Se rompió la moto', p_lat: 23.13, p_lng: -82.35 }],
      ['driver_report_parcel', { p_ride_id: RIDE, p_reason: 'nobody_there', p_note: null, p_lat: 23.13, p_lng: -82.35 }],
    ]);
  });

  it.each([['the function is not there yet', { data: null, error: { code: 'PGRST202', message: 'Could not find the function' } }],
    ['it is not a shipment of the pilot', { data: null, error: null }]])('null when %s', async (_, answer) => {
    rpc.mockResolvedValue(answer);
    expect(await parcelService.get(RIDE)).toBeNull();
  });

  it('a state this app does not know is still a parcel: keep it and ask support', async () => {
    rpc.mockResolvedValue({ data: { ...ROW, state: 'teleported' }, error: null });
    expect(await parcelService.get(RIDE)).toMatchObject({ state: 'support', wait_left_s: null });
  });

  it('a read that did not arrive is not "not a shipment"', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: '', message: 'TypeError: Network request failed' } });
    await expect(parcelService.get(RIDE)).rejects.toBeInstanceOf(NetworkError);
    rpc.mockResolvedValue({ data: null, error: { code: '57014', message: 'canceling statement' } });
    await expect(parcelService.get(RIDE)).rejects.toMatchObject({ code: 'PARCEL_FAILED' });
  });

  it('a refusal carries the code of the server, and an unknown one does not pretend to be', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'P0001', message: 'Espera un poco más.', details: 'parcel_wait_not_over' } });
    const refused = await parcelService.report(RIDE, 'nobody_there', null, null).catch((e: unknown) => e);
    expect(parcelRefusal(refused)).toBe('parcel_wait_not_over');
    rpc.mockResolvedValue({ data: null, error: { code: '42501', message: 'permission denied', details: null } });
    const failed = await parcelService.startAbsence(RIDE, null).catch((e: unknown) => e);
    expect(parcelRefusal(failed)).toBeNull();
    expect(failed).toMatchObject({ code: 'PARCEL_FAILED' });
  });

  it('reads numbers that arrive as text, and an empty instruction as none', async () => {
    rpc.mockResolvedValue({ data: { ...ROW, wait_left_s: '-3', failed_contacts: '2', instructions: '  ', kind: 'return' }, error: null });
    expect(await parcelService.get(RIDE)).toMatchObject({ wait_left_s: 0, failed_contacts: 2, instructions: null, kind: 'return' });
  });
});
