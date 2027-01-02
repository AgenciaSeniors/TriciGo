// The apps decide what to do with a null session by asking whether the auth
// storage could be READ at all: unreadable → keep the cached UI and retry
// (locked keychain, keystore hiccup); readable-but-empty → the session is
// genuinely gone → login. This helper is the single place that knows the
// storage key GoTrue uses.
import { describe, it, expect } from 'vitest';

import { configureStorage, didAuthStorageReadFail, storedSessionUserId } from '../client';
import { createStorageAdapter } from '../storage';

describe('didAuthStorageReadFail', () => {
  it('is false when no adapter was ever configured', () => {
    expect(didAuthStorageReadFail()).toBe(false);
  });

  it('reflects the configured adapter for the GoTrue session key', async () => {
    const adapter = createStorageAdapter({
      get: async () => {
        throw new Error('keystore unavailable');
      },
      set: async () => {},
      remove: async () => {},
    });
    configureStorage(adapter);

    await adapter.getItem('sb-tricigo-auth');
    expect(didAuthStorageReadFail()).toBe(true);
  });

  it('is false after a clean read of the session key', async () => {
    const adapter = createStorageAdapter({
      get: async () => null,
      set: async () => {},
      remove: async () => {},
    });
    configureStorage(adapter);

    await adapter.getItem('sb-tricigo-auth');
    expect(didAuthStorageReadFail()).toBe(false);
  });
});

// TG-501: GoTrue also answers "no session" for one that expired and could not be renewed.
describe('storedSessionUserId', () => {
  const phoneKeeps = (get: () => Promise<string | null>) =>
    configureStorage(createStorageAdapter({ get, set: async () => {}, remove: async () => {} }));

  it('says whose session the phone keeps, also when it expired', async () => {
    phoneKeeps(async () => JSON.stringify({ expires_at: 1, user: { id: 'user-a' } }));
    expect(await storedSessionUserId()).toBe('user-a');
  });

  it('is null when there is none, or what is there is not a session', async () => {
    for (const raw of [null, '', '{', 'null', '{}', '{"user":{"id":7}}']) {
      phoneKeeps(async () => raw);
      expect(await storedSessionUserId()).toBeNull();
    }
  });

  it('is undefined when the phone could not be read', async () => {
    phoneKeeps(async () => { throw new Error('keychain locked'); });
    expect(await storedSessionUserId()).toBeUndefined();
  });
});
