// The apps read a ride through RIDE_COLUMNS (TG-10). A field of `Ride` left out of
// that list reads as undefined, with no error: the arrival marked far from the pin
// (rides.completed_far_from_pin, 00537) lost its warning that way (TG-10
// cross-review R2). Every field of the type is a column the list reads, or one of
// the few that are not columns of rides.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { MISSING_COLUMN_RETRY_MS, OPTIONAL_RIDE_COLUMNS, RIDE_COLUMNS, RIDE_COLUMNS_WITH_GUEST, readRideWithGuest, resetRideProjectionSchemaCache } from '../_ride-projection';

/** Fields of Ride that are not columns of rides: rows of other tables, or values computed in the apps. */
const NOT_COLUMNS = new Set(['waypoints', 'splits', 'estimated_fare_usd', 'final_fare_usd', 'offer_expires_at']);

const types = readFileSync(fileURLToPath(new URL('../../../../types/src/ride.ts', import.meta.url)), 'utf8');
const rideBody = /export interface Ride \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
const rideFields = [...rideBody.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1] ?? '');
const columns = (list: string) => new Set(list.split(',').map((column) => column.trim()));

describe('RIDE_COLUMNS', () => {
  it('reads every field of Ride that is a column of rides', () => {
    expect(rideFields.length).toBeGreaterThan(50);
    // A column of a migration that may not be applied yet is read by readRideWithGuest only.
    const read = new Set([...columns(RIDE_COLUMNS_WITH_GUEST), ...OPTIONAL_RIDE_COLUMNS]);
    expect(rideFields.filter((field) => !read.has(field) && !NOT_COLUMNS.has(field))).toEqual([]);
  });

  it('asks for when the search of a scheduled ride opened (00739), and stops asking once the server says it has no such column', async () => {
    resetRideProjectionSchemaCache();
    const asked: string[] = [];
    const missing = { code: '42703', message: 'column rides.search_started_at does not exist' };
    const read = (list: string) => {
      asked.push(list);
      return Promise.resolve(list.includes('search_started_at') ? { data: null, error: missing } : { data: { id: 'r' }, error: null });
    };
    expect((await readRideWithGuest(read)).error).toBeNull();
    expect(asked).toHaveLength(2);
    expect(columns(asked[0] ?? '').has('search_started_at')).toBe(true);
    expect(columns(asked[1] ?? '').has('search_started_at')).toBe(false);
    expect(columns(asked[1] ?? '').has('driver_redispatch_at')).toBe(true);
    await readRideWithGuest(read);
    expect(asked).toHaveLength(3);
    resetRideProjectionSchemaCache();
  });

  it('asks for the arrival request columns of 00783 and drops all four after the first missing one (TG-160)', async () => {
    resetRideProjectionSchemaCache();
    const asked: string[] = [];
    const missing = { code: '42703', message: 'column rides.gps_override_target does not exist' };
    const read = (list: string) => {
      asked.push(list);
      return Promise.resolve(list.includes('gps_override_') && list.includes('gps_override_target')
        ? { data: null, error: missing } : { data: { id: 'r' }, error: null });
    };
    expect((await readRideWithGuest(read)).error).toBeNull();
    expect(asked).toHaveLength(2);
    for (const column of ['gps_override_request_id', 'gps_override_target', 'gps_override_rejection_id', 'gps_override_rejected_at']) {
      expect(columns(asked[0] ?? '').has(column)).toBe(true);
      expect(columns(asked[1] ?? '').has(column)).toBe(false);
    }
    // The legacy request columns stay in the base list, so the old prompt keeps working.
    expect(columns(asked[1] ?? '').has('gps_override_requested_at')).toBe(true);
    expect(columns(RIDE_COLUMNS).has('gps_override_request_id')).toBe(false);
    resetRideProjectionSchemaCache();
  });

  it('asks for a missing column again after the retry window, so a migration applied in the session is picked up (review B2)', async () => {
    resetRideProjectionSchemaCache();
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-18T05:40:00Z'));
      let migrated = false;
      const asked: string[] = [];
      const read = (list: string) => {
        asked.push(list);
        return Promise.resolve(!migrated && list.includes('gps_override_request_id')
          ? { data: null, error: { code: '42703', message: 'column rides.gps_override_request_id does not exist' } }
          : { data: { id: 'r' }, error: null });
      };
      await readRideWithGuest(read);
      migrated = true;
      // Inside the window the column stays out: one failed read is not repeated on every poll.
      vi.setSystemTime(new Date(Date.now() + MISSING_COLUMN_RETRY_MS - 1));
      await readRideWithGuest(read);
      expect(columns(asked.at(-1) ?? '').has('gps_override_request_id')).toBe(false);
      vi.setSystemTime(new Date(Date.now() + 2));
      await readRideWithGuest(read);
      expect(columns(asked.at(-1) ?? '').has('gps_override_request_id')).toBe(true);
      // A clock moved backwards does not keep a column out for ever either.
      migrated = false;
      await readRideWithGuest(read);
      vi.setSystemTime(new Date(Date.now() - MISSING_COLUMN_RETRY_MS - 1));
      migrated = true;
      await readRideWithGuest(read);
      expect(columns(asked.at(-1) ?? '').has('gps_override_request_id')).toBe(true);
    } finally {
      vi.useRealTimers();
      resetRideProjectionSchemaCache();
    }
  });

  it('reads the arrival marked far from the pin, with or without the guest column', () => {
    expect(columns(RIDE_COLUMNS).has('completed_far_from_pin')).toBe(true);
    expect(columns(RIDE_COLUMNS_WITH_GUEST).has('completed_far_from_pin')).toBe(true);
  });
});

it('drops all scheduled price columns together while 00868 is absent', async () => {
  resetRideProjectionSchemaCache();
  const asked: string[] = [];
  const result = await readRideWithGuest((list) => {
    asked.push(list);
    return Promise.resolve(list.includes('scheduled_repriced_fare_cup')
      ? { data: null, error: { code: '42703', message: 'column rides.scheduled_repriced_fare_cup does not exist' } }
      : { data: { id: 'r' }, error: null });
  });
  expect(result.error).toBeNull();
  expect(asked).toHaveLength(2);
  for (const name of ['scheduled_quoted_fare_cup','scheduled_repriced_fare_cup','scheduled_price_rose']) {
    expect(asked[0]).toContain(name); expect(asked[1]).not.toContain(name);
  }
  resetRideProjectionSchemaCache();
});
