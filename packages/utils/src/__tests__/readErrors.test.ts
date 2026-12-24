import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readErrorKey } from '../readErrors';
import { logger } from '../logger';

beforeEach(() => { vi.spyOn(logger, 'warn').mockClear().mockImplementation(() => {}); });

describe('readErrorKey (TG-390)', () => {
  it.each([
    ['PostgREST without its schema cache', { code: 'PGRST002', message: 'Could not query the database for the schema cache' }],
    ['a statement timeout', { code: '57014', message: 'canceling statement due to statement timeout' }],
    ['an Error with technical text', new Error('relation "x" does not exist')],
    ['our own timeout', { code: '', message: 'AbortError: This operation was aborted' }],
    ['a server error with its status', { status: 503, message: 'Service Unavailable' }],
    ['nothing', undefined],
  ])('%s: a plain "could not load"', (_name, err) => {
    expect(readErrorKey(err, 'test')).toBe('common:ui.error_state.description');
  });

  it.each([
    [{ code: '', message: 'TypeError: Network request failed' }, 'no_connection'],
    [new TypeError('Failed to fetch'), 'no_connection'],
    [{ code: 'PGRST301', message: 'JWT expired' }, 'session_expired'],
    [{ status: 429, message: 'Too many requests' }, 'rate_limited'],
  ])('keeps the causes that help the person', (err, key) => {
    expect(readErrorKey(err, 'test')).toBe(`common:ui.error_state.${key}`);
  });

  it('logs what was read, the code and the cause', () => {
    readErrorKey({ code: 'PGRST002', message: 'Could not query' }, 'rider.devices');
    readErrorKey({ code: '', message: 'TypeError: Network request failed' }, 'rider.devices');
    readErrorKey({ status: 503, message: 'Service Unavailable' }, 'rider.devices');
    expect(vi.mocked(logger.warn).mock.calls).toEqual([
      ['[read] failed', { read: 'rider.devices', code: 'PGRST002', cause: 'unknown' }],
      ['[read] failed', { read: 'rider.devices', code: 'none', cause: 'no_connection' }],
      ['[read] failed', { read: 'rider.devices', code: '503', cause: 'unknown' }],
    ]);
  });

  it('never logs the words of the error: they can quote a person', () => {
    readErrorKey({ code: 'phone=+5355512345 already exists', message: 'Key (phone)=(+5355512345)', details: 'Ana Pérez' }, 'rider.devices');
    readErrorKey(new Error('Ana Pérez'), 'rider.devices');
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toMatch(/5355512345|Ana/);
  });
});
