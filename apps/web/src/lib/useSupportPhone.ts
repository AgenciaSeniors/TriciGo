'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { supportContactService, useSupportPhones } from '@tricigo/api';
import {
  orderSupportPhones,
  primarySupportPhone,
  readCachedSupportPhone,
  resolveSupportPhone,
  supportWhatsAppUrl,
  type SupportPhoneStore,
} from '@tricigo/utils';
import { useReadAgain } from '@/hooks/useReadAgain';

// localStorage is only touched inside effects (SSR-safe) and always inside try/catch
// (private mode, blocked storage).
const store: SupportPhoneStore = {
  getItem: async (key) => {
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: async (key, value) => {
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* storage unavailable */
    }
  },
  removeItem: async (key) => {
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  },
};

/**
 * Support WhatsApp number: the last one received (cached) at once, then the server's answer, which
 * replaces it (also with null when the server knows none); the cache alone stays when the server
 * cannot be reached. Null when unknown. `loading` is true until the server answered or failed.
 * It is read again when the tab or the connection comes back: the shift may have changed, and a page
 * left open would send people to an operator who has gone.
 */
export function useSupportPhone(): { phone: string | null; loading: boolean } {
  const [phone, setPhone] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  // The server's answer wins, even when the cache read resolves after it.
  const answered = useRef(false);
  const lastRead = useRef(0);

  const read = useCallback(() => {
    const turn = ++lastRead.current;
    const newest = () => turn === lastRead.current;
    let reached = false;
    resolveSupportPhone(async () => {
      const contact = await supportContactService.fetch();
      // A slow answer to an older read is neither shown nor kept.
      if (!newest()) return { status: 'unreachable' };
      reached = contact.status === 'ok';
      return contact;
    }, store)
      .then((value) => {
        if (!newest()) return;
        answered.current = true;
        // Out of reach and with nothing kept, the one on the screen stays.
        setPhone((now) => (reached ? value : value ?? now));
      })
      .catch(() => {})
      .finally(() => {
        if (newest()) setLoading(false);
      });
  }, []);

  useEffect(() => {
    let over = false;
    void readCachedSupportPhone(store).then((cached) => {
      if (!over && !answered.current && cached) setPhone(cached);
    });
    read();
    return () => {
      over = true;
      lastRead.current += 1;
    };
  }, [read]);
  useReadAgain(read, true);

  return { phone, loading };
}

/**
 * The link to the support WhatsApp: the operator on shift when the server names
 * one (get_support_contact, 00683) and else the first number of platform_config
 * (00682). Both are public reads. Never empty: until they answer, and in the
 * server's HTML, it is the built-in number. `text` is typed in the chat.
 */
export function useSupportWhatsApp(text?: string): string {
  const { phone: onShift } = useSupportPhone();
  const configPhones = useSupportPhones();
  return supportWhatsAppUrl(primarySupportPhone(orderSupportPhones(onShift, configPhones)), text);
}
