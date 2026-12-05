// Screen tests — stand-in for @react-native-community/netinfo: always online.
import { vi } from 'vitest';

const online = { type: 'wifi', isConnected: true, isInternetReachable: true, details: null };

const NetInfo = {
  configure: vi.fn(),
  fetch: vi.fn(async () => online),
  addEventListener: vi.fn((listener: (state: typeof online) => void) => {
    listener(online);
    return () => {};
  }),
  useNetInfo: () => online,
};

export const { configure, fetch, addEventListener, useNetInfo } = NetInfo;
export default NetInfo;
