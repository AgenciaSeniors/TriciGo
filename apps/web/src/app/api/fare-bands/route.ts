import { buildFareTable, PLACE_PAGE_VEHICLES } from '@/lib/public-fares';
import { getPublicFaresServer } from '@/lib/public-fares-server';

// Only expose the same minimums as the public service pages. The existing
// reader handles caching and timeouts. Never cache a missing fare in the CDN.
export async function GET() {
  const result = await getPublicFaresServer();
  const table = result.ok
    ? buildFareTable([...PLACE_PAGE_VEHICLES], result.data.configs, result.data.rules)
    : { vehicles: [] };
  return Response.json(table, { headers: { 'Cache-Control': 'no-store' } });
}
