// The apps read a ride through RIDE_COLUMNS (TG-10). A field of `Ride` left out of
// that list reads as undefined, with no error: the arrival marked far from the pin
// (rides.completed_far_from_pin, 00537) lost its warning that way (TG-10
// cross-review R2). Every field of the type is a column the list reads, or one of
// the few that are not columns of rides.
import { beforeEach, describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  OPTIONAL_RIDE_COLUMNS,
  RIDE_COLUMNS,
  RIDE_COLUMNS_WITH_GUEST,
  readRideWithGuest,
  resetRideProjectionSchemaCache,
} from '../_ride-projection';

/** Fields of Ride that are not columns of rides: rows of other tables, or values computed in the apps. */
const NOT_COLUMNS = new Set(['waypoints', 'splits', 'estimated_fare_usd', 'final_fare_usd', 'offer_expires_at']);

const types = readFileSync(fileURLToPath(new URL('../../../../types/src/ride.ts', import.meta.url)), 'utf8');
const rideBody = /export interface Ride \{([\s\S]*?)\n\}/.exec(types)?.[1] ?? '';
const rideFields = [...rideBody.matchAll(/^ {2}(\w+)\??:/gm)].map((match) => match[1] ?? '');
const columns = (list: string) => new Set(list.split(',').map((column) => column.trim()));

describe('RIDE_COLUMNS', () => {
  it('reads every field of Ride that is a column of rides', () => {
    expect(rideFields.length).toBeGreaterThan(50);
    // The optional ones are asked for by readRideWithGuest while the server has them.
    const read = new Set([...columns(RIDE_COLUMNS_WITH_GUEST), ...OPTIONAL_RIDE_COLUMNS]);
    expect(rideFields.filter((field) => !read.has(field) && !NOT_COLUMNS.has(field))).toEqual([]);
  });

  it('reads the arrival marked far from the pin, with or without the guest column', () => {
    expect(columns(RIDE_COLUMNS).has('completed_far_from_pin')).toBe(true);
    expect(columns(RIDE_COLUMNS_WITH_GUEST).has('completed_far_from_pin')).toBe(true);
  });
});

// TG-90: the searching screen of a scheduled ride counts from search_started_at (00739). The
// column is asked for while the server has it, and dropped once, for the session, when it does not.
describe('readRideWithGuest and search_started_at', () => {
  beforeEach(() => resetRideProjectionSchemaCache());

  const server = (has: { searchStart: boolean; redispatch: boolean }) => {
    const asked: string[] = [];
    const read = async (list: string) => {
      asked.push(list);
      const missing = (!has.searchStart && list.includes('search_started_at') && 'search_started_at')
        || (!has.redispatch && list.includes('driver_redispatch_at') && 'driver_redispatch_at');
      return missing
        ? { data: null, error: { code: '42703', message: `column rides.${missing} does not exist` } }
        : { data: { id: 'r1', search_started_at: has.searchStart ? '2026-12-18T15:40:00Z' : undefined }, error: null };
    };
    return { asked, read };
  };

  it('reads it when 00739 is applied', async () => {
    const { asked, read } = server({ searchStart: true, redispatch: true });
    const result = await readRideWithGuest(read);
    expect(result.data?.search_started_at).toBe('2026-12-18T15:40:00Z');
    expect(asked).toHaveLength(1);
    expect(asked[0]).toContain('search_started_at');
    expect(asked[0]).toContain('driver_redispatch_at');
  });

  it('without 00739 it reads the ride all the same, and stops asking for the column', async () => {
    const { asked, read } = server({ searchStart: false, redispatch: true });
    expect((await readRideWithGuest(read)).error).toBeNull();
    expect(asked).toHaveLength(2);
    expect(asked[1]).not.toContain('search_started_at');
    expect(asked[1]).toContain('driver_redispatch_at');
    await readRideWithGuest(read);
    expect(asked).toHaveLength(3);
    expect(asked[2]).not.toContain('search_started_at');
  });

  it('without 00739 and 00753 it drops both, one at a time', async () => {
    const { asked, read } = server({ searchStart: false, redispatch: false });
    expect((await readRideWithGuest(read)).error).toBeNull();
    expect(asked.at(-1)).not.toMatch(/search_started_at|driver_redispatch_at/);
  });
});
