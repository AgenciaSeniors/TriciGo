import { useState, useEffect } from 'react';
import NetInfo from '@react-native-community/netinfo';
import { isOnlineFromNetInfo } from '@/lib/connectivity';

/**
 * Centralized connectivity hook.
 * Returns whether the device currently has internet connectivity.
 */
export function useConnectivity() {
  const [isConnected, setIsConnected] = useState(true);

  useEffect(() => {
    const unsubscribe = NetInfo.addEventListener((state) => {
      setIsConnected((last) => isOnlineFromNetInfo(state, last));
    });
    return () => unsubscribe();
  }, []);

  return { isConnected };
}
