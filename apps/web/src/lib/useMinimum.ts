'use client';

import { useEffect, useState } from 'react';
import { BANDS, bandIndexAt, type FareTable } from '@/lib/public-fares';

export type PublishedFares = FareTable & { asOf?: string };

export function currentMinimum(table: PublishedFares, slug: string, instant: Date) {
  const vehicle = table.vehicles.find(item => item.slug === slug);
  if (!vehicle || vehicle.bands.length !== BANDS.length) return null;
  if (!BANDS.every(({ start, end }, i) => {
    const band = vehicle.bands[i];
    return band?.start === start && band.end === end && Number.isFinite(band.fromCup) && band.fromCup > 0;
  })) return null;
  const clock = new Intl.DateTimeFormat('en-GB', {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'America/Havana',
  });
  const band = vehicle.bands[bandIndexAt(clock.format(instant))];
  return band ? { ...band, asOf: table.asOf } : null;
}

async function readTable(): Promise<PublishedFares> {
  const response = await fetch('/api/fare-bands', { credentials: 'omit', cache: 'no-store' });
  if (!response.ok) throw new Error('Fare schedule unavailable');
  return response.json();
}

let shared: Promise<PublishedFares> | undefined;
let expires = 0;
function tableAt(now: number) {
  if (!shared || now >= expires) {
    expires = now + 600_000;
    shared = readTable().catch(() => {
      shared = undefined;
      return { vehicles: [] };
    });
  }
  return shared;
}

// Re-evaluate the band on the Cuban clock, even if a visitor leaves this
// page open overnight. Only one request per refresh across all mounted cards.
export function useMinimum(slug: string) {
  const [fare, setFare] = useState<ReturnType<typeof currentMinimum>>();
  useEffect(() => {
    let live = true;
    let timer: number;
    async function refresh() {
      window.clearTimeout(timer);
      if (document.hidden) return;
      let next = null;
      try {
        next = currentMinimum(await tableAt(Date.now()), slug, new Date());
      } catch { /* No amount without valid data and a supported time zone. */ }
      if (!live) return;
      setFare(next);
      timer = window.setTimeout(refresh, 60000 - Date.now() % 60000);
    }
    void refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      live = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [slug]);
  return fare;
}
