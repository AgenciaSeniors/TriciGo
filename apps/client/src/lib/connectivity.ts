/**
 * Whether the app can reach the internet, from a NetInfo state.
 *
 * `isConnected` only says there is a network. In Cuba the common case is a
 * Wi-Fi or data network without internet, and the app kept saying nothing
 * while every request failed (QA R2-08). `isInternetReachable` answers the
 * real question; `null` (a check still running) says nothing new, so what was
 * known stays (`last`). At startup that is online: the banner does not flash.
 * While offline, NetInfo passes by `null` each time it checks again; read as
 * online, it sent the queued work again every 5 seconds (TG-334).
 */
export function isOnlineFromNetInfo(state: {
  isConnected: boolean | null;
  isInternetReachable?: boolean | null;
}, last = true): boolean {
  if (state.isConnected === false) return false;
  return state.isInternetReachable ?? last;
}

/**
 * NetInfo reachability against our own server instead of Google's
 * generate_204: what matters to the rider is whether TriciGo answers, and the
 * Android default (network validation) depends on Google being reachable.
 * `/auth/v1/health` answers 200 to a GET with the public key (HEAD gives 405).
 */
export function netInfoReachabilityConfig(supabaseUrl: string, anonKey: string) {
  if (!supabaseUrl || !anonKey) return null;
  return {
    reachabilityUrl: `${supabaseUrl.replace(/\/+$/, '')}/auth/v1/health`,
    reachabilityMethod: 'GET' as const,
    reachabilityHeaders: { apikey: anonKey },
    reachabilityTest: async (response: Response) => response.status === 200,
    reachabilityLongTimeout: 60_000,
    reachabilityShortTimeout: 5_000,
    reachabilityRequestTimeout: 15_000,
    useNativeReachability: false,
  };
}
