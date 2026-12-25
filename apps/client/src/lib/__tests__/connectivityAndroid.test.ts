// TG-334: the rider's side of apps/driver/src/lib/__tests__/connectivityAndroid.test.ts.
// The real NetInfo, with our patch, over an Android that says there is internet
// while TriciGo does not answer.
import { expect, it, vi } from 'vitest';
import NetInfo from '@react-native-community/netinfo';
import { isOnlineFromNetInfo, netInfoReachabilityConfig } from '../connectivity';

vi.mock('react-native', () => ({
  Platform: { OS: 'android' },
  NativeModules: {
    RNCNetInfo: {
      getCurrentState: async () => ({ type: 'wifi', isConnected: true, isInternetReachable: true, details: {} }),
      addListener: () => {},
      removeListeners: () => {},
      configure: () => {},
    },
  },
  NativeEventEmitter: class { addListener() { return { remove: () => {} }; } },
}));
// The source, which is what the phone runs (`react-native` in its package.json).
vi.mock('@react-native-community/netinfo', () => import('../../../../../node_modules/@react-native-community/netinfo/src/index'));

it('Android saying there is internet is not TriciGo answering', { timeout: 30_000 }, async () => {
  vi.useFakeTimers();
  let serverAnswers = false;
  vi.stubGlobal('fetch', vi.fn(async () => {
    if (!serverAnswers) throw new TypeError('Network request failed');
    return { status: 200 };
  }));
  NetInfo.configure(netInfoReachabilityConfig('https://test.supabase.co', 'pk')!);
  const heard: boolean[] = [];
  let online = true;
  const stop = NetInfo.addEventListener((state) => {
    const now = isOnlineFromNetInfo(state, online);
    if (now !== online) heard.push(now);
    online = now;
  });
  for (let i = 0; i < 30; i++) {
    void NetInfo.refresh();
    await vi.advanceTimersByTimeAsync(5_000);
  }
  expect(heard).toEqual([false]);

  serverAnswers = true;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(heard).toEqual([false, true]);

  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
