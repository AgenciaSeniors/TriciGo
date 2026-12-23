// TG-129 part 2: the "desde" schedule on the general transport pages (the hub,
// the 16 provinces and the 26 cities). Same reader, same 600 s cache and same
// display as the four service pages; the prices are the citywide rules, so the
// table is the same on every place page. All four vehicles show; the airport
// minimum shows only when get_zone_fare_minimums returns it (00725).
//
// The page awaits getPublicFaresServer() and passes the result in, like
// ServiceLanding does: an async child would suspend inside renderToString.

import { PublicFares } from '@/components/PublicFares';
import type { PublicFaresResult } from '@/lib/public-fares-server';
import { PLACE_PAGE_VEHICLES, buildFareTable } from '@/lib/public-fares';

export function TransportFares({ fares }: { fares: PublicFaresResult }) {
  const table = fares.ok ? buildFareTable([...PLACE_PAGE_VEHICLES], fares.data.configs, fares.data.rules) : null;
  return (
    <PublicFares
      table={table}
      maxBillableWaitMinutes={fares.ok ? fares.data.maxBillableWaitMinutes : null}
      zoneMinimums={fares.ok ? fares.data.zoneMinimums : []}
    />
  );
}
