// Screen tests — stand-in for @react-native-community/netinfo: always connected.
// The real package requires react-native from Node (outside the alias), which
// fails to load. A test that needs "no internet" makes the backend fail
// (fakeSupabase) and calls setOnlineStatus(false) from @tricigo/api, like the
// app does when NetInfo reports it.
import { vi } from 'vitest';

const CONNECTED = { type: 'wifi', isConnected: true, isInternetReachable: true, details: null };

const NetInfo = {
  fetch: vi.fn(async () => CONNECTED),
  refresh: vi.fn(async () => CONNECTED),
  configure: vi.fn(),
  addEventListener: vi.fn(() => () => {}),
};

export default NetInfo;
export const useNetInfo = () => CONNECTED;
