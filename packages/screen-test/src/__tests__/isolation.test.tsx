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
import { createElement } from 'react';
import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Alert, Text } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { setSearchParams } from '../stubs/expo-router';
import { renderScreen, screenText, waitFor } from '../dom';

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

describe('environment', () => {
  // A developer's shell may hold an app's .env (a real Supabase URL, demo mode on).
  // isolate-env.ts clears it, and setup-native.ts points both prefixes at the fake
  // project, so code that reads either one talks to the fake backend.
  it('starts from the fake project under both prefixes and nothing else of the shell', async () => {
    const { FAKE_SUPABASE_URL, FAKE_SUPABASE_KEY } = await import('../noNetwork');
    expect(process.env.EXPO_PUBLIC_SUPABASE_URL).toBe(FAKE_SUPABASE_URL);
    expect(process.env.NEXT_PUBLIC_SUPABASE_URL).toBe(FAKE_SUPABASE_URL);
    expect(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY).toBe(FAKE_SUPABASE_KEY);
    expect(process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY).toBe(FAKE_SUPABASE_KEY);
    expect(process.env.EXPO_PUBLIC_DEMO_MODE).toBe('false');
    const set = Object.keys(process.env).filter((k) => /^(EXPO|NEXT)_PUBLIC_|^SUPABASE_(URL|ANON_KEY|SERVICE_ROLE_KEY)$/.test(k)).sort();
    expect(set).toEqual([
      'EXPO_PUBLIC_DEMO_MODE',
      'EXPO_PUBLIC_SUPABASE_ANON_KEY',
      'EXPO_PUBLIC_SUPABASE_URL',
      'NEXT_PUBLIC_SUPABASE_ANON_KEY',
      'NEXT_PUBLIC_SUPABASE_URL',
    ]);
  });
});

describe('a test that runs past its timeout', () => {
  // vitest reports the timeout and moves on, but the test body keeps running, and
  // its act() is still open. React queued the next test's render inside that act()
  // and did not draw it, so the next screen came out empty and every test after it
  // failed (verifyCode.screen.test.tsx under CI load: 1 timeout, 6 empty screens).
  // The cleanup waits for the abandoned act() to end before the next test starts.
  const screen = (text: string) => () => createElement(Text, null, text);

  it.fails('times out while its act() is still open', async () => {
    await renderScreen(screen('primera pantalla'));
    // Opens one act() after another for 400 ms, well past the 50 ms budget.
    await waitFor(() => {
      throw new Error('never shows');
    }, 400);
  }, 50);

  it('the next test still draws its own screen', async () => {
    await renderScreen(screen('segunda pantalla'));
    expect(screenText()).toBe('segunda pantalla');
  });
});
