import { useCallback, useEffect, useRef, useState } from 'react';
import { getSupabaseClient } from '@tricigo/api';
import { useRefreshOnFocus } from '@/hooks/useRefreshOnFocus';

interface Point { latitude: number; longitude: number }

/** Only a server band, scoped to this account and pickup, may appear on the home. */
export function useAreaDriverBand(userId: string | undefined, pickup: Point | null | undefined): number | null {
  const lat = pickup?.latitude;
  const lng = pickup?.longitude;
  const key = userId && lat !== undefined && lng !== undefined ? `${userId}:${lat},${lng}` : null;
  const [answer, setAnswer] = useState<{ key: string; band: number | null } | null>(null);
  const generation = useRef(0);
  const read = useCallback(async () => {
    const request = ++generation.current;
    if (!key) return;
    try {
      const { data, error } = await getSupabaseClient().rpc('get_area_driver_band', { p_lat: lat, p_lng: lng });
      if (request !== generation.current || error) return;
      setAnswer({ key, band: typeof data === 'number' && Number.isInteger(data) && data >= 5 ? data : null });
    } catch {
      // Keep the last successful answer for this pickup through a failed read.
    }
  }, [key, lat, lng]);
  useEffect(() => {
    // Clear even when changing A -> B -> A: an old answer is not a new read of A.
    setAnswer(null);
    void read();
    const timer = setInterval(() => { void read(); }, 30_000);
    return () => { generation.current += 1; clearInterval(timer); };
  }, [read]);
  useRefreshOnFocus(read);
  return answer?.key === key ? answer?.band ?? null : null;
}
