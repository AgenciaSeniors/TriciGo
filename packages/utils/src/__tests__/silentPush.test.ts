import { describe, it, expect } from 'vitest';
import { isSilentPush } from '../silentPush';

// Data-only pushes wake a background task and must never be shown: with the app open they still
// reach the foreground notification handler, which would drop an EMPTY notification in the tray.

describe('isSilentPush', () => {
  it('is true for the ride offer launch and the keepalive nudge, whatever they carry', () => {
    expect(isSilentPush({ title: null, body: null, data: { type: 'ride_offer_launch', ride_id: 'r1' } })).toBe(true);
    expect(isSilentPush({ title: null, body: null, data: { type: 'driver_keepalive' } })).toBe(true);
    expect(isSilentPush({ title: 'x', body: 'y', data: { type: 'driver_keepalive' } })).toBe(true);
  });

  it('is true for any message with no title and no body, so a new data-only type is never shown', () => {
    expect(isSilentPush({ title: null, body: null, data: { type: 'something_new' } })).toBe(true);
    expect(isSilentPush({ title: '', body: '  ', data: {} })).toBe(true);
    expect(isSilentPush({ title: undefined, body: undefined })).toBe(true);
  });

  it('is false for a notification people read', () => {
    expect(isSilentPush({ title: 'Viaje disponible cerca', body: 'Recogida: Playa', data: { type: 'ride_offer' } })).toBe(false);
    expect(isSilentPush({ title: 'Solo título', body: null, data: { type: 'system' } })).toBe(false);
    expect(isSilentPush({ title: null, body: 'Solo cuerpo' })).toBe(false);
    // The amount of a completed ride, as it was sent before and after 00815 (TG-469).
    for (const unit of ['TRC', 'TriciCoin']) {
      expect(isSilentPush({ title: 'Viaje completado', body: `Pago: 2,974 ${unit}. ¡Gracias por viajar con TriciGo!`, data: { type: 'ride' } })).toBe(false);
    }
  });
});
