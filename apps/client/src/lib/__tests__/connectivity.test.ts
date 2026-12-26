import { describe, expect, it } from 'vitest';
import { isOnlineFromNetInfo, netInfoReachabilityConfig } from '../connectivity';

// QA R2-08: with Wi-Fi up but no internet, no "sin conexión" notice.
describe('isOnlineFromNetInfo', () => {
  it('a network without internet is offline', () => {
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: false })).toBe(false);
  });

  it('no network is offline', () => {
    expect(isOnlineFromNetInfo({ isConnected: false, isInternetReachable: null })).toBe(false);
  });

  it('unknown reachability (first check still running) counts as online', () => {
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: null })).toBe(true);
    expect(isOnlineFromNetInfo({ isConnected: null, isInternetReachable: undefined })).toBe(true);
  });

  it('unknown reachability keeps what was known: NetInfo passes by it on every check', () => {
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: null }, false)).toBe(false);
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: null }, true)).toBe(true);
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: true }, false)).toBe(true);
  });

  it('network and internet is online', () => {
    expect(isOnlineFromNetInfo({ isConnected: true, isInternetReachable: true })).toBe(true);
  });
});

describe('netInfoReachabilityConfig', () => {
  it('checks our own server with GET and the public key, not Google', async () => {
    const cfg = netInfoReachabilityConfig('https://x.supabase.co/', 'pk');
    expect(cfg).not.toBeNull();
    expect(cfg!.reachabilityUrl).toBe('https://x.supabase.co/auth/v1/health');
    expect(cfg!.reachabilityMethod).toBe('GET');
    expect(cfg!.reachabilityHeaders).toEqual({ apikey: 'pk' });
    expect(cfg!.useNativeReachability).toBe(false);
    expect(await cfg!.reachabilityTest({ status: 200 } as Response)).toBe(true);
    expect(await cfg!.reachabilityTest({ status: 503 } as Response)).toBe(false);
  });

  it('without the server settings keeps NetInfo as it is', () => {
    expect(netInfoReachabilityConfig('', 'pk')).toBeNull();
    expect(netInfoReachabilityConfig('https://x.supabase.co', '')).toBeNull();
  });
});
