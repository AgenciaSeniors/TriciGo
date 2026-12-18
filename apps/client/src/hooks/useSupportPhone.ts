import { useEffect, useState } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { supportContactService } from '@tricigo/api';
import { readCachedSupportPhone, resolveSupportPhone, type SupportPhoneStore } from '@tricigo/utils';
import { useRefreshOnFocus } from './useRefreshOnFocus';

const store: SupportPhoneStore = {
  getItem: (key) => AsyncStorage.getItem(key),
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: (key) => AsyncStorage.removeItem(key),
};

// All mounted help surfaces share one public contact and one storage key.
// A late response must never change either one, even after navigation.
const subscribers = new Set<(phone: string | null) => void>();
let latestRead = 0;
let cacheUpdate = Promise.resolve();

async function refreshContact() {
  const read = ++latestRead;
  // Several mounted screens can receive the same foreground event.
  await Promise.resolve();
  if (read !== latestRead) return;
  const contact = await supportContactService.fetch();
  if (read !== latestRead) return;

  // A storage write already in progress cannot be cancelled. Finish it before
  // committing the newer answer or reading the offline fallback.
  cacheUpdate = cacheUpdate.then(async () => {
    if (read !== latestRead) return;
    const phone = await resolveSupportPhone(async () => contact, store);
    if (read !== latestRead) return;
    subscribers.forEach(notify => notify(phone));
  });
}

/**
 * The support WhatsApp number: the last one received (cached) at once, then the server's answer
 * (operator on shift, else the last one), which replaces it, also with null when the server knows
 * none. The cache alone stays when the server cannot be reached. `null` when no number is known:
 * the screens then use the configured numbers (orderSupportPhones with useSupportPhones, 00682).
 * `loading` is true until the server answered or failed.
 */
export function useSupportPhone(): { phone: string | null; loading: boolean } {
  const [phone, setPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let answered = false;
    const receive = (value: string | null) => {
      answered = true;
      setPhone(value);
      setLoading(false);
    };
    subscribers.add(receive);
    void readCachedSupportPhone(store).then(cached => {
      if (subscribers.has(receive) && !answered && cached) setPhone(cached);
    });
    return () => { subscribers.delete(receive); };
  }, []);

  useRefreshOnFocus(refreshContact);
  return { phone, loading };
}
