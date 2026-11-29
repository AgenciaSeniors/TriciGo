// ============================================================
// Screen tests start clean: what one test leaves in a stub's storage, in the
// route params or in a spy does not reach the next test. Without it a test can
// pass or fail depending on the order the file runs in (cross-review R1 of
// screen-tests: expo-secure-store kept its map between tests).
//
// The tests in each pair run in order: the first leaves something behind, the
// second checks it is gone.
// ============================================================

import { describe, expect, it } from 'vitest';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { setSearchParams } from '../stubs/expo-router';

describe('expo-secure-store', () => {
  it('writes a session', async () => {
    await SecureStore.setItemAsync('session', 'first-test-session');
    SecureStore.setItem('sync', 'first-test-value');
    expect(await SecureStore.getItemAsync('session')).toBe('first-test-session');
  });

  it('the next test does not see it', async () => {
    expect(await SecureStore.getItemAsync('session')).toBeNull();
    expect(SecureStore.getItem('sync')).toBeNull();
  });
});

describe('AsyncStorage', () => {
  it('writes an item', async () => {
    await AsyncStorage.setItem('tricigo_language', 'en');
  });

  it('the next test does not see it', async () => {
    expect(await AsyncStorage.getItem('tricigo_language')).toBeNull();
  });
});

describe('route params and spies', () => {
  it('sets params and navigates', () => {
    setSearchParams({ phone: '+5350000001' });
    router.push('/somewhere');
    Alert.alert('Error', 'x');
  });

  it('the next test starts with no params and empty spies', () => {
    expect(useLocalSearchParams()).toEqual({});
    expect(router.push).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  });
});
