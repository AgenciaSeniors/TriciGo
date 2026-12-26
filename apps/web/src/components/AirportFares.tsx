// TG-129: what a car costs from Terminal 3 to a named place, by hour. Server component.
//
// One table with a column per car: on a phone two tables pushed the booking link
// a screen further down. Consecutive hours with the same prices are one row, so a
// trip that always costs the airport minimum says "A cualquier hora". With a large
// browser font each row stacks (.route-fares in globals.css); the roles keep it a
// table for a screen reader then.

import type { PublicFaresResult } from '@/lib/public-fares-server';
import {
  AIRPORT_FARE_TEXT,
  PUBLIC_FARE_TEXT as T,
  buildRouteFares,
  routeBandLabel,
  routeFareIntro,
  vehicleLabel,
} from '@/lib/public-fares';
import type { AirportTrip } from '@/lib/airport-routes';
import { formatCUP } from '@tricigo/utils/currency';

const note = { color: 'var(--text-secondary)', fontSize: '0.92rem', lineHeight: 1.6, margin: 0 } as const;

export function AirportFares({ fares, trip }: { fares: PublicFaresResult; trip: AirportTrip }) {
  const route = fares.ok ? buildRouteFares(fares.data, trip) : null;
  return (
    <section aria-labelledby="route-fares-title" style={{ margin: '0 0 1.25rem' }}>
      <h2 id="route-fares-title" style={{ fontSize: '1.25rem', fontWeight: 700, margin: '0 0 0.5rem', color: 'var(--text-primary)' }}>
        {AIRPORT_FARE_TEXT.title}
      </h2>
      {!route ? (
        <p role="status" style={note}>{T.unavailable}</p>
      ) : (
        <>
          <p style={note}>{routeFareIntro(trip.place)}</p>
          <div className="route-fares">
            <table role="table" aria-labelledby="route-fares-title" data-route-fares>
              <thead role="rowgroup">
                <tr role="row">
                  <th role="columnheader" scope="col">{T.band_header}</th>
                  {route.vehicles.map((slug) => (
                    <th key={slug} role="columnheader" scope="col">{vehicleLabel(slug)}</th>
                  ))}
                </tr>
              </thead>
              <tbody role="rowgroup">
                {route.rows.map((row) => (
                  <tr key={row.start} role="row">
                    <th role="rowheader" scope="row">{routeBandLabel(row)}</th>
                    {row.amounts.map((amount, i) => (
                      <td key={route.vehicles[i]} role="cell" data-vehicle={vehicleLabel(route.vehicles[i]!)}>{formatCUP(amount)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p style={note}>{T.weather}</p>
        </>
      )}
    </section>
  );
}
