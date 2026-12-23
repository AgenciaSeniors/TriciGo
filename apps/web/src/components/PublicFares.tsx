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
  zoneMinimumNotes,
  type FareTable,
  type ZoneMinimumRow,
} from '@/lib/public-fares';

interface Props {
  /** null when the prices could not be read. */
  table: FareTable | null;
  maxBillableWaitMinutes: number | null;
  /**
   * What get_zone_fare_minimums returned (00725, the airport). A note shows only
   * for the vehicles of this block with a row, with the real amount. Empty for
   * deliveries, which never pay a zone minimum.
   */
  zoneMinimums: ZoneMinimumRow[];
}

const cellPadding = '0.5rem min(2vw, 0.75rem)';
const note = { color: 'var(--text-secondary)', fontSize: '0.9rem', lineHeight: 1.6, margin: '0 0 0.5rem' } as const;

export function PublicFares({ table, maxBillableWaitMinutes, zoneMinimums }: Props) {
  const vehicles = table?.vehicles ?? [];
  const zoneNotes = zoneMinimumNotes(vehicles.map((v) => v.slug), zoneMinimums);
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
            className="public-fares"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 17rem), 1fr))',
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
                  // Let prices wrap at spaces without splitting a time or amount into digits.
                  overflowWrap: 'normal',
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
                    <th scope="col" style={{ textAlign: 'left', padding: cellPadding, color: 'var(--text-tertiary)', fontWeight: 600 }}>
                      {T.band_header}
                    </th>
                    <th scope="col" style={{ textAlign: 'right', padding: cellPadding, color: 'var(--text-tertiary)', fontWeight: 600 }}>
                      {T.from_header}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {v.bands.map((b) => (
                    <tr key={b.start} style={{ borderTop: '1px solid var(--border-light)' }}>
                      <th scope="row" style={{ textAlign: 'left', padding: cellPadding, color: 'var(--text-secondary)', fontWeight: 500 }}>
                        {bandLabel(b)}
                      </th>
                      <td data-fare style={{ textAlign: 'right', padding: cellPadding, color: 'var(--text-primary)', fontWeight: 700 }}>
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
          {zoneNotes.map((z) => (
            <p key={z} data-zone-minimum style={note}>
              {z}
            </p>
          ))}
          <p style={note}>{T.approx}</p>
        </>
      )}
      <p style={note}>{T.availability}</p>
    </section>
  );
}
