// TG-96 point 8: one notice and one main button per step (rule from TG-108).
import { describe, expect, it } from 'vitest';
import { showFinishBanner, stepEmphasis } from '../tripStep';

const base = { offerFinish: true, awaitingRider: false, pendingStop: false };

describe('showFinishBanner', () => {
  it('is not shown next to «Llegué al destino» during the ride', () => {
    expect(showFinishBanner({ ...base, status: 'in_progress' })).toBe(false);
  });

  it('is shown at the destination on an earlier step, where the app is behind the ride', () => {
    for (const status of ['accepted', 'driver_en_route', 'arrived_at_pickup']) {
      expect(showFinishBanner({ ...base, status })).toBe(true);
    }
  });

  it('is shown during the ride while a stop is still pending', () => {
    expect(showFinishBanner({ ...base, status: 'in_progress', pendingStop: true })).toBe(true);
  });

  it('is not shown away from the destination', () => {
    expect(showFinishBanner({ ...base, status: 'driver_en_route', offerFinish: false })).toBe(false);
  });

  it('keeps the way back while the passenger has not answered, wherever the driver is', () => {
    expect(showFinishBanner({ ...base, status: 'in_progress', offerFinish: false, awaitingRider: true })).toBe(true);
  });
});

describe('stepEmphasis', () => {
  it('steps the button back only while the finish banner leads', () => {
    expect(stepEmphasis({ finishBannerShown: true })).toBe('secondary');
    expect(stepEmphasis({ finishBannerShown: false })).toBe('primary');
  });
});
