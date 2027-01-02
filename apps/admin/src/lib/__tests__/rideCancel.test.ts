// The "who canceled and why" line of the panel's rides list, its CSV and the
// read-only ride detail (TG-98). It used to append rides.cancellation_reason as
// stored: "Sistema · searching_abandoned".
import { describe, expect, it } from 'vitest';
import { rideCancelSummary } from '../rideCancel';

// The panel loads only its own namespace, so `common:` keys fall back to the
// default the code passes. This t() does the same.
const t = (key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? key;

describe('rideCancelSummary', () => {
  it('names a search the server canceled in words, not with its code', () => {
    const line = rideCancelSummary(t, 'system', 'searching_abandoned');
    expect(line).toBe('Sistema · La búsqueda se canceló porque la app o la página estuvo cerrada o sin conexión unos minutos');
    expect(line).not.toContain('searching_abandoned');
  });

  it('on a scheduled ride, says no driver took it in time', () => {
    expect(rideCancelSummary(t, 'system', 'searching_abandoned', { is_scheduled: true })).toBe(
      'Sistema · El viaje programado se canceló porque ningún conductor lo tomó a tiempo',
    );
  });

  it('turns the reason a person picked into words', () => {
    expect(rideCancelSummary(t, 'driver', 'no_show')).toBe('Conductor · El pasajero no apareció');
    expect(rideCancelSummary(t, 'staff', 'admin_cancel')).toBe('Soporte · Cancelado por el equipo de TriciGo');
    // Codes older app builds sent, March to July 2026.
    expect(rideCancelSummary(t, 'driver', 'passenger_no_show')).toBe('Conductor · El pasajero no apareció');
    expect(rideCancelSummary(t, 'customer', 'user_canceled')).toBe('Pasajero · Cancelado por el pasajero');
  });

  it('keeps what an admin typed, and leaves out a code it does not know', () => {
    expect(rideCancelSummary(t, 'staff', 'El pasajero pidió cancelar por teléfono')).toBe(
      'Soporte · El pasajero pidió cancelar por teléfono',
    );
    expect(rideCancelSummary(t, 'system', 'some_future_code')).toBe('Sistema');
    expect(rideCancelSummary(t, null, null)).toBe('Sin dato');
  });
});
