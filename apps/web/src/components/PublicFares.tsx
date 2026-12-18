// TG-129: the "desde" prices of a service page, a schedule per vehicle.
// Server component. It shows the whole day with no current band highlighted,
// so the visitor's time zone changes nothing. One small table per vehicle
// keeps the schedule readable on a 360 px screen without scrolling sideways.

import {
  PUBLIC_FARE_TEXT as T,
  bandLabel,
  fromLabel,
  vehicleLabel,
  waitNotice,
  type FareTable,
} from '@/lib/public-fares';

interface Props {
  /** null when the prices could not be read. */
  table: FareTable | null;
  maxBillableWaitMinutes: number | null;
  /** Passenger cars pay the airport zone minimum (00725); deliveries never do. */
  showAirportNote: boolean;
}

const note = { color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6, margin: '0 0 0.5rem' } as const;

export function PublicFares({ table, maxBillableWaitMinutes, showAirportNote }: Props) {
  const vehicles = table?.vehicles ?? [];
  return (
    <section aria-labelledby="public-fares-title" style={{ margin: '0 0 2.5rem' }}>
      <h2 id="public-fares-title" style={{ fontSize: '1.35rem', fontWeight: 700, margin: '0 0 0.75rem', color: 'var(--text-primary)' }}>
        {T.title}
      </h2>
      {vehicles.length === 0 ? (
        <p role="status" data-testid="public-fares-unavailable" style={note}>
          {T.unavailable}
        </p>
      ) : (
        <>
          <p style={note}>{T.intro}</p>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
              gap: '0.75rem',
              margin: '1rem 0',
            }}
          >
            {vehicles.map((v) => (
              <table
                key={v.slug}
                data-vehicle={v.slug}
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  background: 'var(--bg-card)',
                  border: '1px solid var(--border-light)',
                  borderRadius: '0.75rem',
                  fontSize: '0.92rem',
                }}
              >
                <caption style={{ textAlign: 'left', fontWeight: 700, color: 'var(--text-primary)', padding: '0 0 0.35rem' }}>
                  {vehicleLabel(v.slug)}
                </caption>
                <thead>
                  <tr>
                    <th scope="col" style={{ textAlign: 'left', padding: '0.5rem 0.75rem', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                      {T.band_header}
                    </th>
                    <th scope="col" style={{ textAlign: 'right', padding: '0.5rem 0.75rem', color: 'var(--text-tertiary)', fontWeight: 600 }}>
                      {T.from_header}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {v.bands.map((b) => (
                    <tr key={b.start} style={{ borderTop: '1px solid var(--border-light)' }}>
                      <th scope="row" style={{ textAlign: 'left', padding: '0.5rem 0.75rem', color: 'var(--text-secondary)', fontWeight: 500 }}>
                        {bandLabel(b)}
                      </th>
                      <td data-fare style={{ textAlign: 'right', padding: '0.5rem 0.75rem', color: 'var(--text-primary)', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {fromLabel(b.fromCup)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ))}
          </div>
          <p style={note}>{waitNotice(vehicles.map((v) => v.freeWaitMinutes), maxBillableWaitMinutes)}</p>
          <p style={note}>{T.weather}</p>
          {showAirportNote && <p style={note}>{T.airport}</p>}
          <p style={note}>{T.approx}</p>
        </>
      )}
      <p style={note}>{T.availability}</p>
    </section>
  );
}
