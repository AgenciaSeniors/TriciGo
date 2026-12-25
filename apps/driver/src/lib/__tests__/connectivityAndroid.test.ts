// ============================================================
// TG-334: Android says there is internet and TriciGo does not answer.
//
// The real @react-native-community/netinfo (with our patch in patches/) over an
// Android that answers "validated" to every question. NetInfo 11.5.2 handed
// that answer to its listeners although we ask for our own check
// (useNativeReachability: false): each re-check read "connected" and our check
// put it back to "not connected", so all that waits for the connection to come
// back sent its work again every 5 seconds (measured on Android, 2026-12-25: one
// ticket, 25 times in two and a half minutes).
// ============================================================
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({ isConnected: true, isInternetReachable: true, tell: (_state: object) => {} }));

vi.mock('react-native', () => {
  const RNCNetInfo = {
    getCurrentState: async () => (await new Promise((done) => { setTimeout(done, 20); }), { type: 'wifi', isConnected: phone.isConnected, isInternetReachable: phone.isInternetReachable, details: { ssid: 'CASA', ipAddress: '192.168.1.20' } }),
    addListener: () => {},
    removeListeners: () => {},
    configure: () => {},
  };
  return {
    Platform: { OS: 'android' },
    NativeModules: { RNCNetInfo },
    TurboModuleRegistry: { get: () => RNCNetInfo },
    NativeEventEmitter: class {
      addListener(_event: string, heard: (state: object) => void) {
        phone.tell = heard;
        return { remove: () => {} };
      }
    },
    AppState: { addEventListener: () => ({ remove: () => {} }) },
  };
});
let serverAnswers = true;
/** The server takes the request and never says anything. */
let serverHangs = false;
/** How long the server takes, in ms. */
let serverTakes = 200;
/** Checks of the connection: how many went out, how many are out, and the most at the same time. */
const checks = { sent: 0, out: 0, most: 0 };
/** The time Android and our server take to answer. */
const flush = () => vi.advanceTimersByTimeAsync(300);

async function start() {
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('EXPO_PUBLIC_SUPABASE_ANON_KEY', 'pk');
  const connectivity = await import('../connectivity');
  const heard: boolean[] = [];
  connectivity.subscribeConnectivity(() => heard.push(connectivity.getDriverOnlineStatus()));
  await flush();
  return { ...connectivity, heard };
}

// The first case loads the library: it can pass 5 s on a loaded CI machine.
describe('the connection on Android', { timeout: 30_000 }, () => {
  beforeEach(() => {
    vi.resetModules();
    // The source, which is what the phone runs (`react-native` in its package.json). Again for
    // each case: resetModules keeps what a mock gave, and one NetInfo would serve them all.
    vi.doMock('@react-native-community/netinfo', () => import('../../../../../node_modules/@react-native-community/netinfo/src/index'));
    vi.useFakeTimers();
    Object.assign(phone, { isConnected: true, isInternetReachable: true });
    serverAnswers = true;
    serverHangs = false;
    serverTakes = 200;
    Object.assign(checks, { sent: 0, out: 0, most: 0 });
    vi.stubGlobal('fetch', vi.fn((_url: string, { signal }: { signal: AbortSignal }) => new Promise((answer, fail) => {
      checks.sent += 1;
      checks.out += 1;
      checks.most = Math.max(checks.most, checks.out);
      let over = false;
      const end = (settle: () => void) => {
        if (over) return;
        over = true;
        checks.out -= 1;
        settle();
      };
      signal.addEventListener('abort', () => end(() => fail(new Error('Aborted'))));
      if (serverHangs) return;
      setTimeout(() => end(() => {
        if (serverAnswers) answer({ status: 200 });
        else fail(new TypeError('Network request failed'));
      }), serverTakes);
    })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('with TriciGo not answering, checking again never reads as the connection coming back', async () => {
    const { heard, recheckConnectivity, getDriverOnlineStatus } = await start();
    serverAnswers = false;
    // What a request without an answer does, every 5 seconds for two and a half minutes.
    for (let i = 0; i < 30; i++) {
      recheckConnectivity(true);
      await vi.advanceTimersByTimeAsync(5_000);
    }
    expect(getDriverOnlineStatus()).toBe(false);
    expect(heard).toEqual([false]);
  });

  it('a change Android tells by itself does not count either', async () => {
    const { heard, recheckConnectivity } = await start();
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    phone.tell({ type: 'wifi', isConnected: true, isInternetReachable: true, details: { strength: 50 } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(heard).toEqual([false]);
  });

  it('says it is back as soon as TriciGo answers', async () => {
    const { heard, recheckConnectivity } = await start();
    serverAnswers = false;
    recheckConnectivity(true);
    await vi.advanceTimersByTimeAsync(20_000);
    serverAnswers = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(heard).toEqual([false, true]);
  });

  it('work kept on the phone goes out every 30 seconds without an answer, and at once when it is back', async () => {
    const { recheckConnectivity } = await start();
    const { executeOrQueue, initOfflineQueue, registerOfflineMutation } = await import('@tricigo/api');
    await initOfflineQueue({ getAllKeys: async () => [], getItem: async () => null, setItem: async () => {}, removeItem: async () => {} });
    let tries = 0;
    registerOfflineMutation('ticket', async () => {
      tries += 1;
      await new Promise((done) => { setTimeout(done, 200); });
      if (serverAnswers) return;
      recheckConnectivity(); // as every request without an answer does
      throw new TypeError('Network request failed');
    });
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    // The rest of the app keeps asking for things too.
    const others = setInterval(() => { if (!serverAnswers) recheckConnectivity(); }, 1_000);
    void executeOrQueue('ticket');
    await vi.advanceTimersByTimeAsync(150_000);
    // It was 25 on the phone.
    expect(tries).toBeLessThanOrEqual(6);
    const before = tries;
    serverAnswers = true;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(tries).toBe(before + 1);
    clearInterval(others);
  });

  // Measured on Android on 2026-12-25: 148 checks in two and a half minutes, up to 6 in one second.
  // Those the timer starts could not be canceled, and one more stayed going each time a re-check met one.
  it('checks one at a time, and no more than every 5 seconds without an answer', async () => {
    const { recheckConnectivity } = await start();
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    Object.assign(checks, { sent: 0, most: 0 });
    const others = setInterval(() => recheckConnectivity(true), 5_900);
    await vi.advanceTimersByTimeAsync(150_000);
    clearInterval(others);
    expect(checks.most).toBe(1);
    expect(checks.sent).toBeLessThanOrEqual(31);
  });

  it('knows that a server which never answers is offline, whatever else asks again', async () => {
    const { heard, recheckConnectivity } = await start();
    serverHangs = true;
    const others = setInterval(() => recheckConnectivity(true), 5_000);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(heard).toEqual([false]);
    // The one on its way still hangs until its 15 seconds; the next one goes out at once.
    serverHangs = false;
    await vi.advanceTimersByTimeAsync(15_300);
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
    clearInterval(others);
  });

  // Codex, offline-one-queue-v7 (B1): each question 5 seconds later canceled the check that was
  // about to answer. 13 checks in a minute, 11 of them canceled, and never back.
  it('comes back on a slow connection, while the app keeps asking', async () => {
    const { heard, recheckConnectivity, getDriverOnlineStatus } = await start();
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    expect(heard).toEqual([false]);
    serverAnswers = true;
    serverTakes = 7_000;
    Object.assign(checks, { sent: 0, most: 0 });
    const others = setInterval(() => recheckConnectivity(true), 5_000);
    // The next check goes out 5 seconds after the one that failed, and takes 7.
    await vi.advanceTimersByTimeAsync(12_300);
    expect(heard).toEqual([false, true]);
    expect(checks).toMatchObject({ sent: 1, most: 1 });
    await vi.advanceTimersByTimeAsync(60_000);
    clearInterval(others);
    expect(getDriverOnlineStatus()).toBe(true);
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
  });

  // Codex, offline-one-queue-v8 (B1): Android also tells, on the same Wi-Fi, that its own idea of the
  // internet changed. Each notice canceled the check on its way: 12 in a minute.
  const wifi = (more: object = {}, details: object = {}) => ({
    type: 'wifi', isConnected: true, isInternetReachable: true, ...more,
    details: { ssid: 'CASA', ipAddress: '192.168.1.20', strength: 80, ...details },
  });
  /** Every 5 seconds, a notice of the same Wi-Fi. What the phone may leave out or move is not a change. */
  function noticesOfTheSameWifi() {
    let n = 0;
    return setInterval(() => {
      n += 1;
      phone.tell(wifi({ isInternetReachable: n % 2 === 0 }, n % 3 === 0 ? { ssid: null, strength: 20 } : {}));
    }, 5_000);
  }

  it('notices of the same Wi-Fi do not cancel the check: back on a slow connection', async () => {
    const { heard, recheckConnectivity } = await start();
    phone.tell(wifi());
    await flush();
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    expect(heard).toEqual([false]);
    serverAnswers = true;
    serverTakes = 7_000;
    Object.assign(checks, { sent: 0, most: 0 });
    const notices = noticesOfTheSameWifi();
    await vi.advanceTimersByTimeAsync(12_300);
    expect(heard).toEqual([false, true]);
    await vi.advanceTimersByTimeAsync(60_000);
    clearInterval(notices);
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
  });

  it('notices of the same Wi-Fi do not cancel the check: a server that hangs is offline in 15 seconds', async () => {
    const { heard } = await start();
    phone.tell(wifi());
    await flush();
    serverHangs = true;
    const notices = noticesOfTheSameWifi();
    await vi.advanceTimersByTimeAsync(5_100); // the first one starts a check
    expect(heard).toEqual([]);
    await vi.advanceTimersByTimeAsync(15_000);
    clearInterval(notices);
    expect(heard).toEqual([false]);
    expect(checks.most).toBe(1);
  });

  it.each([
    ['another Wi-Fi', wifi({}, { ssid: 'PARQUE', ipAddress: '10.0.0.7' })],
    ['the same name with another address', wifi({}, { ipAddress: '192.168.1.99' })],
    ['mobile data', { type: 'cellular', isConnected: true, isInternetReachable: true, details: { carrier: 'CUBACEL' } }],
  ])('%s is another network: it is checked at once', async (_, network) => {
    const { heard, recheckConnectivity } = await start();
    phone.tell(wifi());
    await flush();
    serverAnswers = false;
    recheckConnectivity(true);
    await vi.advanceTimersByTimeAsync(5_000);
    serverHangs = true; // the check that goes out now stays there
    await vi.advanceTimersByTimeAsync(5_000);
    expect(heard).toEqual([false]);
    serverAnswers = true;
    serverHangs = false;
    const sent = checks.sent;
    phone.tell(network);
    await flush();
    expect(checks.sent).toBe(sent + 1);
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
  });

  it('asking about one interface does not touch the check on its way', async () => {
    const { heard, recheckConnectivity } = await start();
    serverAnswers = false;
    recheckConnectivity(true);
    await flush();
    serverAnswers = true;
    serverTakes = 7_000;
    const NetInfo = (await import('@react-native-community/netinfo')).default;
    const others = setInterval(() => { void NetInfo.fetch('cellular'); }, 5_000);
    await vi.advanceTimersByTimeAsync(12_300);
    clearInterval(others);
    expect(heard).toEqual([false, true]);
  });

  it('with nothing asking again it is back within 15 seconds, also after a check that hangs', async () => {
    const { heard, recheckConnectivity } = await start();
    serverHangs = true;
    recheckConnectivity(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(heard).toEqual([false]);
    serverHangs = false;
    await vi.advanceTimersByTimeAsync(15_300);
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
  });

  it('a new network is checked at once, even with a check of the old one still out', async () => {
    const { heard, recheckConnectivity } = await start();
    serverHangs = true;
    recheckConnectivity(true);
    await vi.advanceTimersByTimeAsync(17_000);
    expect(heard).toEqual([false]);
    serverHangs = false;
    phone.tell({ type: 'cellular', isConnected: true, isInternetReachable: true, details: {} });
    await flush();
    expect(heard).toEqual([false, true]);
    expect(checks.most).toBe(1);
  });

  it('while it is online it checks every minute', async () => {
    await start();
    checks.sent = 0;
    await vi.advanceTimersByTimeAsync(305_000);
    expect(checks.sent).toBe(5);
  });

  it('without a network it is offline at once, and back when the network returns', async () => {
    const { heard } = await start();
    phone.tell({ type: 'none', isConnected: false, isInternetReachable: false, details: null });
    await flush();
    expect(heard).toEqual([false]);
    phone.tell({ type: 'wifi', isConnected: true, isInternetReachable: true, details: {} });
    await flush();
    expect(heard).toEqual([false, true]);
  });

  it('stays online while TriciGo answers, also when Android cannot reach Google', async () => {
    const { heard, recheckConnectivity, getDriverOnlineStatus } = await start();
    phone.isInternetReachable = false;
    recheckConnectivity(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getDriverOnlineStatus()).toBe(true);
    expect(heard).toEqual([]);
  });
});
