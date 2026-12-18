import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { setNetworkFailureListener, setOnlineStatus } from '@tricigo/api';

let online = true;
const listeners = new Set<() => void>();
export const getDriverOnlineStatus = () => online;
export const subscribeConnectivity = (notify: () => void) => {
  listeners.add(notify);
  return () => { listeners.delete(notify); };
};

export function netInfoReachabilityConfig(url: string, key: string) {
  if (!url || !key) return null;
  return {
    reachabilityUrl: `${url.replace(/\/+$/, '')}/auth/v1/health`,
    reachabilityMethod: 'GET' as const,
    reachabilityHeaders: { apikey: key },
    reachabilityTest: async (response: Response) => response.status === 200,
    reachabilityLongTimeout: 60_000,
    reachabilityShortTimeout: 5_000,
    reachabilityRequestTimeout: 15_000,
    useNativeReachability: false,
  };
}

let lastRefresh: number | null = null;
export function recheckConnectivity(force = false) {
  if (!force && lastRefresh !== null && Math.abs(Date.now() - lastRefresh) < 5000) return;
  lastRefresh = Date.now();
  void NetInfo.refresh().catch(() => {});
}

// Configure before registering any driver listener. Queue retry ticks never set this snapshot.
const config = netInfoReachabilityConfig(
  process.env.EXPO_PUBLIC_SUPABASE_URL ?? '', process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '',
);
if (config) NetInfo.configure(config);
NetInfo.addEventListener((state) => {
  const next = state.isConnected === false || state.isInternetReachable === false ? false
    : state.isConnected === true && state.isInternetReachable === true ? true : online;
  setOnlineStatus(next);
  if (next === online) return;
  online = next;
  listeners.forEach((notify) => notify());
});
setNetworkFailureListener(recheckConnectivity);
AppState.addEventListener('change', (state) => { if (state === 'active') recheckConnectivity(true); });
