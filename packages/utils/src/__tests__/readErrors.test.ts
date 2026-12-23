import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readErrorKey } from '../readErrors';
import { logger } from '../logger';

beforeEach(() => { vi.spyOn(logger, 'warn').mockImplementation(() => {}); });

describe('readErrorKey (TG-390)', () => {
  it.each([
    ['PostgREST without its schema cache', { code: 'PGRST002', message: 'Could not query the database for the schema cache' }],
    ['a statement timeout', { code: '57014', message: 'canceling statement due to statement timeout' }],
    ['an Error with technical text', new Error('relation "x" does not exist')],
    ['our own timeout', { code: '', message: 'AbortError: This operation was aborted' }],
    ['a server error with its status', { status: 503, message: 'Service Unavailable' }],
    ['nothing', undefined],
  ])('%s: a plain "could not load"', (_name, err) => {
    expect(readErrorKey(err)).toBe('common:ui.error_state.description');
  });

  it.each([
    [{ code: '', message: 'TypeError: Network request failed' }, 'no_connection'],
    [new TypeError('Failed to fetch'), 'no_connection'],
    [{ code: 'PGRST301', message: 'JWT expired' }, 'session_expired'],
    [{ status: 429, message: 'Too many requests' }, 'rate_limited'],
  ])('keeps the causes that help the person', (err, key) => {
    expect(readErrorKey(err)).toBe(`common:ui.error_state.${key}`);
  });

  it('leaves the technical text in the log', () => {
    readErrorKey({ code: 'PGRST002', message: 'Could not query' });
    expect(logger.warn).toHaveBeenCalledWith('[read] failed', { code: 'PGRST002', message: 'Could not query' });
  });
});
