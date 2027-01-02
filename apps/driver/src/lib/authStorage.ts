/**
 * Supabase session storage for the driver app.
 *
 * Imported for its side effect: it calls configureStorage before anything creates the Supabase
 * client. The JS entry point (index.ts) imports it first. When Android runs the app with no screen
 * (a data-only push, a location update for the background task), nothing renders, so a module
 * that only the screens import never loads, and the client would start with no storage: no
 * session, every call as `anon`.
 */
import { Platform } from 'react-native';
import { configureStorage, createStorageAdapter } from '@tricigo/api';
import { logger } from '@tricigo/utils';
import { SECURE_STORE_SERVICE } from '@/lib/secureStoreService';

// Use SecureStore on native, localStorage on web
declare const localStorage: any;

const storageOps =
  Platform.OS === 'web'
    ? {
        get: (key: string) => Promise.resolve(localStorage.getItem(key)),
        set: (key: string, value: string) => {
          localStorage.setItem(key, value);
          return Promise.resolve();
        },
        remove: (key: string) => {
          localStorage.removeItem(key);
          return Promise.resolve();
        },
      }
    : (() => {
        const SecureStore = require('expo-secure-store');
        // iOS only: expo-secure-store defaults to WHEN_UNLOCKED, which makes the
        // item unreadable while the device is LOCKED. This app is woken in the
        // background by the location task while the phone sits locked in the
        // driver's pocket — the normal case for a driver — so the session must
        // be readable then. Without this the keychain rejected with
        // errSecInteractionNotAllowed on every locked wake, the background task
        // read the session as absent and shut its own location updates down
        // (Sentry TRICIGO-MOBILE-14). AFTER_FIRST_UNLOCK still keeps the item
        // encrypted at rest until the first unlock after boot. No-op on Android,
        // whose keystore has no equivalent locked-device restriction.
        //
        // The service rename is what makes the option take effect on an install
        // that already holds a session. expo-secure-store applies
        // keychainAccessible on its SecItemAdd path only; an existing key takes
        // the SecItemUpdate path, which rewrites the value and leaves
        // kSecAttrAccessible untouched forever. keychainService is part of the
        // keychain's primary key, so writing under a new one is an Add, and the
        // accessibility sticks. The old entry is adopted (see `legacy` below)
        // rather than deleted-and-rewritten: nothing may delete a session before
        // its replacement is safely stored.
        const secureStoreOptions = {
          keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK,
          keychainService: SECURE_STORE_SERVICE,
        };
        return {
          get: (key: string) => SecureStore.getItemAsync(key, secureStoreOptions),
          set: (key: string, value: string) =>
            SecureStore.setItemAsync(key, value, secureStoreOptions),
          remove: (key: string) => SecureStore.deleteItemAsync(key, secureStoreOptions),
        };
      })();

// Entries written before the service rename, under expo-secure-store's default
// service. Read-only: createStorageAdapter adopts them into the current store on
// first read, then clears them.
const legacyStorageOps =
  Platform.OS === 'web'
    ? undefined
    : (() => {
        const SecureStore = require('expo-secure-store');
        return {
          get: (key: string) => SecureStore.getItemAsync(key),
          remove: (key: string) => SecureStore.deleteItemAsync(key),
        };
      })();

const adapter = createStorageAdapter(storageOps, {
  legacy: legacyStorageOps,
  // The error GoTrue never sees. For 23 minutes on 2026-09-21 a driver's app
  // ran as `anon` because this read failed, and nothing said so anywhere.
  onReadError: (key, error) => {
    logger.warn('[Auth] session storage read failed', { key, error: String(error) });
  },
});
configureStorage(adapter);
