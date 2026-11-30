import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_CHAIN, parseSmsRoutes, resolveSmsChain } from './sms.ts';

// Runs the real sms.ts. Replaced: Deno (its env), and _shared/d7.ts, whose calls the D7 provider makes.
const d7 = vi.hoisted(() => ({ sendSmsViaD7: vi.fn() }));
vi.mock('./d7.ts', () => d7);

const env: Record<string, string> = {};
beforeEach(() => {
  vi.stubGlobal('Deno', { env: { get: (name: string) => env[name] } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const KNOWN = ['d7', 'other'];

describe('parseSmsRoutes', () => {
  it('reads an object of prefix -> ordered provider names', () => {
    expect(parseSmsRoutes({ default: ['d7', 'other'], '+536': ['other', 'd7'] }, KNOWN)).toEqual({
      routes: { default: ['d7', 'other'], '+536': ['other', 'd7'] },
      ignored: 0,
    });
  });

  it('reads the same table stored as text, as the panel saves it', () => {
    expect(parseSmsRoutes('{"default":["d7"],"+536":["other"]}', KNOWN)?.routes).toEqual({
      default: ['d7'],
      '+536': ['other'],
    });
  });

  it.each([['{not json'], [['d7']], [42], [null], [true]])('is null for %j', (value) => {
    expect(parseSmsRoutes(value, KNOWN)).toBeNull();
  });

  it('drops providers that are not registered and an entry left empty', () => {
    expect(parseSmsRoutes({ default: ['d7', 'mesagio'], '+536': ['mesagio'] }, KNOWN)).toEqual({
      routes: { default: ['d7'] },
      ignored: 2,
    });
  });

  it('keeps the first of a repeated name', () => {
    expect(parseSmsRoutes({ default: ['other', 'd7', 'other'] }, KNOWN)?.routes).toEqual({ default: ['other', 'd7'] });
  });

  it.each([['536'], ['+53a'], [''], ['+']])('ignores the key %j', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  // platform_config is readable with the publishable key (00517): a full number would be public.
  it.each([['+5363123456'], ['+1202555']])('refuses %j, longer than 6 digits', (key) => {
    expect(parseSmsRoutes({ [key]: ['d7'] }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });

  it('takes a prefix of exactly 6 digits', () => {
    expect(parseSmsRoutes({ '+536312': ['other'] }, KNOWN)?.routes).toEqual({ '+536312': ['other'] });
  });

  it('ignores an entry that is not a list', () => {
    expect(parseSmsRoutes({ default: 'd7' }, KNOWN)).toEqual({ routes: {}, ignored: 1 });
  });
});

describe('resolveSmsChain', () => {
  const routes = { default: ['d7', 'other'], '+536': ['other', 'd7'], '+5363': ['d7'] };

  it('is D7 alone with no table', () => {
    expect(resolveSmsChain(null, '+5363123456')).toEqual(['d7']);
    expect(DEFAULT_CHAIN).toEqual(['d7']);
  });

  it('takes the longest prefix that matches', () => {
    expect(resolveSmsChain(routes, '+5364123456')).toEqual(['other', 'd7']);
    expect(resolveSmsChain(routes, '+5363123456')).toEqual(['d7']);
  });

  it('takes the default when no prefix matches', () => {
    expect(resolveSmsChain(routes, '+5355512345')).toEqual(['d7', 'other']);
  });

  it('is D7 alone when nothing matches and there is no default', () => {
    expect(resolveSmsChain({ '+536': ['other'] }, '+5355512345')).toEqual(['d7']);
  });

  it('returns a copy', () => {
    const chain = resolveSmsChain(routes, '+5355512345');
    chain.push('x');
    expect(routes.default).toEqual(['d7', 'other']);
  });
});
