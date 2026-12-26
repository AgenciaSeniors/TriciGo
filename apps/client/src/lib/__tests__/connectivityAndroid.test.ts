// TG-334: the rider's side of apps/driver/src/lib/__tests__/connectivityAndroid.test.ts.
// The real NetInfo, with our patch, over an Android that says there is internet
// while TriciGo does not answer.
import { expect, it, vi } from 'vitest';
import NetInfo from '@react-native-community/netinfo';
import { isOnlineFromNetInfo, netInfoReachabilityConfig } from '../connectivity';

const phone = vi.hoisted(() => ({ tell: (_state: object) => {} }));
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
  NativeEventEmitter: class {
    addListener(_event: string, heard: (state: object) => void) { phone.tell = heard; return { remove: () => {} }; }
  },
}));
// The source, which is what the phone runs (`react-native` in its package.json).
vi.mock('@react-native-community/netinfo', () => import('../../../../../node_modules/@react-native-community/netinfo/src/index'));

it('Android saying there is internet is not TriciGo answering', { timeout: 30_000 }, async () => {
  vi.useFakeTimers();
  let serverAnswers = false;
  let serverHangs = false;
  let serverTakes = 0;
  vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise((answer, fail) => {
    signal.addEventListener('abort', () => fail(new Error('Aborted')));
    if (serverHangs) return;
    setTimeout(() => (serverAnswers ? answer({ status: 200 }) : fail(new TypeError('Network request failed'))), serverTakes);
  })));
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
  await vi.advanceTimersByTimeAsync(5_100);
  expect(heard).toEqual([false, true]);

  // Offline again, and back on a slow connection: asking every 5 seconds does not cancel the check
  // that is about to answer (Codex, offline-one-queue-v7, B1).
  serverAnswers = false;
  void NetInfo.refresh();
  await vi.advanceTimersByTimeAsync(100);
  expect(heard).toEqual([false, true, false]);
  serverAnswers = true;
  serverTakes = 7_000;
  for (let i = 0; i < 6; i++) {
    void NetInfo.refresh();
    await vi.advanceTimersByTimeAsync(5_000);
  }
  expect(heard).toEqual([false, true, false, true]);

  // Nor do Android's own notices about the same Wi-Fi (offline-one-queue-v8, B1).
  const wifi = (isInternetReachable: boolean) => ({ type: 'wifi', isConnected: true, isInternetReachable, details: {} });
  const notices = async (seconds: number) => {
    for (let s = 0; s < seconds; s += 5) {
      phone.tell(wifi(s % 2 === 1));
      await vi.advanceTimersByTimeAsync(5_000);
    }
  };
  await vi.advanceTimersByTimeAsync(10_000);
  heard.length = 0;
  serverHangs = true;
  await notices(20);
  expect(heard).toEqual([false]);
  serverHangs = false;
  await notices(30);
  expect(heard).toEqual([false, true]);

  // Another network is checked at once.
  serverHangs = true;
  await notices(20);
  serverHangs = false;
  serverTakes = 0;
  heard.length = 0;
  phone.tell({ type: 'cellular', isConnected: true, isInternetReachable: true, details: {} });
  await vi.advanceTimersByTimeAsync(100);
  expect(heard).toEqual([true]);

  stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
