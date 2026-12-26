// TG-96 point 8: one notice and one main button per step (rule from TG-108).
import { describe, expect, it } from 'vitest';
import { colors, midnightEmber } from '@tricigo/theme';
import { contrast } from '../../../../client/src/__tests__/contrast';
import { finishHasAnswer, showFinishBanner, stepButtonLook, stepEmphasis } from '../tripStep';

const base = { offerFinish: true, awaitingRider: false, finishAnswered: false, pendingStop: false };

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

  it('stays during the ride near the destination once the finish came back with an answer to see', () => {
    expect(showFinishBanner({ ...base, status: 'in_progress', finishAnswered: true })).toBe(true);
    // Away from the destination, as before: the step leads.
    expect(showFinishBanner({ ...base, status: 'in_progress', offerFinish: false, finishAnswered: true })).toBe(false);
  });
});

describe('finishHasAnswer', () => {
  it('is true for every answer the driver has to see', () => {
    for (const phase of ['rider_rejected', 'no_proof', 'needs_support', 'error']) {
      expect(finishHasAnswer(phase)).toBe(true);
    }
  });

  it('is false before the finish is asked, while it is sent or waits, and for the driver\'s own question', () => {
    for (const phase of ['idle', 'confirm', 'sending', 'awaiting_rider']) expect(finishHasAnswer(phase)).toBe(false);
  });
});

describe('stepButtonLook', () => {
  it('is brand orange with a black label at full weight, and has neither when it steps back (TG-103)', () => {
    expect(stepButtonLook('primary', colors.brand.orange)).toEqual({
      variant: 'primary', forceDark: false, labelColor: colors.brand.black,
      style: { backgroundColor: colors.brand.orange, minHeight: 56 },
    });
    expect(stepButtonLook('secondary', colors.brand.orange)).toEqual({
      variant: 'outline', forceDark: true, style: { minHeight: 56 },
    });
  });

  it('is the full button in the phase\'s color at full weight', () => {
    expect(stepButtonLook('primary', '#f97316')).toEqual({
      variant: 'primary', forceDark: false, labelColor: colors.neutral[950], style: { backgroundColor: '#f97316', minHeight: 56 },
    });
  });

  it.each([
    ['accent[500]', midnightEmber.accent[500]], ['accent[600]', midnightEmber.accent[600]], ['accent[700]', midnightEmber.accent[700]],
    ['success', midnightEmber.state.success], ['the green of «Cobrando…»', '#15803D'],
  ])('its label reads at 4.5:1 or more on %s', (_name, phase) => {
    expect(contrast(stepButtonLook('primary', phase).labelColor!, phase)).toBeGreaterThanOrEqual(4.5);
  });

  it('is outlined, with no background, while the finish banner leads', () => {
    expect(stepButtonLook('secondary', '#f97316')).toEqual({ variant: 'outline', forceDark: true, style: { minHeight: 56 } });
  });

  it('keeps the variant without a phase color (the stop\'s departure)', () => {
    expect(stepButtonLook('primary')).toEqual({ variant: 'primary', forceDark: false });
    expect(stepButtonLook('secondary')).toEqual({ variant: 'outline', forceDark: true });
  });
});

describe('stepEmphasis', () => {
  it('keeps arrival available but outlined outside the arrival radius, including an unknown position', () => {
    expect(stepEmphasis({ finishBannerShown: false, status: 'in_progress', withinArrivalRadius: false })).toBe('secondary');
    expect(stepEmphasis({ finishBannerShown: false, status: 'in_progress' })).toBe('secondary');
    expect(stepEmphasis({ finishBannerShown: false, status: 'in_progress', withinArrivalRadius: true })).toBe('primary');
    expect(stepEmphasis({ finishBannerShown: true, status: 'in_progress', withinArrivalRadius: true })).toBe('secondary');
    expect(stepEmphasis({ finishBannerShown: false, status: 'arrived_at_destination' })).toBe('primary');
  });

  it('steps the button back only while the finish banner leads', () => {
    expect(stepEmphasis({ finishBannerShown: true })).toBe('secondary');
    expect(stepEmphasis({ finishBannerShown: false })).toBe('primary');
  });
});
