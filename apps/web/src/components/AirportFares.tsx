// TG-129: what a car costs from Terminal 3 to a named place, by hour. Server component.
//
// One table with a column per car: on a phone two tables pushed the booking link
// a screen further down. Consecutive hours with the same prices are one row, so a
// trip that always costs the airport minimum says "A cualquier hora".

import type { PublicFaresResult } from '@/lib/public-fares-server';
import {
  AIRPORT_FARE_TEXT,
  PUBLIC_FARE_TEXT as T,
  buildRouteFares,
  routeBandLabel,
  routeFareIntro,
  vehicleLabel,
  zoneMinimumNotes,
} from '@/lib/public-fares';
import type { AirportTrip } from '@/lib/airport-routes';
import { formatCUP } from '@tricigo/utils/currency';

const cellPadding = '0.5rem min(2vw, 0.75rem)';
const note = { color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6, margin: '0 0 0.5rem' } as const;

export function AirportFares({ fares, trip }: { fares: PublicFaresResult; trip: AirportTrip }) {
  const route = fares.ok ? buildRouteFares(fares.data, trip) : null;
  return (
    <section aria-labelledby="route-fares-title" style={{ margin: '0 0 1.75rem' }}>
      <h2 id="route-fares-title" style={{ fontSize: '1.25rem', fontWeight: 700, margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
        {AIRPORT_FARE_TEXT.title}
      </h2>
      {!route || !fares.ok ? (
        <p role="status" style={note}>{T.unavailable}</p>
      ) : (
        <>
          <p style={note}>{routeFareIntro(trip.place)}</p>
          <table
            data-route-fares
            style={{
              width: '100%',
              // Let prices wrap at spaces without splitting a time or amount into digits.
              overflowWrap: 'normal',
              borderCollapse: 'collapse',
              background: 'var(--bg-card)',
              border: '1px solid var(--border-light)',
              fontSize: '0.92rem',
              margin: '0.75rem 0',
            }}
          >
            <thead>
              <tr>
                <th scope="col" style={{ textAlign: 'left', padding: cellPadding, color: 'var(--text-tertiary)', fontWeight: 600 }}>
                  {T.band_header}
                </th>
                {route.vehicles.map((slug) => (
                  <th key={slug} scope="col" style={{ textAlign: 'right', padding: cellPadding, color: 'var(--text-tertiary)', fontWeight: 600 }}>
                    {vehicleLabel(slug)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {route.rows.map((row) => (
                <tr key={row.start} style={{ borderTop: '1px solid var(--border-light)' }}>
                  <th scope="row" style={{ textAlign: 'left', padding: cellPadding, color: 'var(--text-secondary)', fontWeight: 500 }}>
                    {routeBandLabel(row)}
                  </th>
                  {row.amounts.map((amount, i) => (
                    <td key={route.vehicles[i]} style={{ textAlign: 'right', padding: cellPadding, color: 'var(--text-primary)', fontWeight: 700 }}>
                      {formatCUP(amount)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {zoneMinimumNotes(route.vehicles, fares.data.zoneMinimums).map((zone) => (
            <p key={zone} style={note}>{zone}</p>
          ))}
          <p style={note}>{T.weather} {T.availability}</p>
        </>
      )}
    </section>
  );
}
