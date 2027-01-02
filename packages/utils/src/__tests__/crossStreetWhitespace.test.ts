import { describe, expect, it } from 'vitest';
import { parseCubanAddress } from '../geo';

describe.each(['e/', 'entre'])('Cross-street separator %s', separator => {
  const prefix = `23 ${separator}`;

  it('keeps waiting for the first crossing after spaces', () => {
    expect(parseCubanAddress(prefix + '  ')).toEqual({ main: '23', cross1: '', partial: 'waiting_cross1' });
  });

  it('keeps waiting for the second crossing after spaces', () => {
    expect(parseCubanAddress(prefix + ' L y  ')).toEqual({ main: '23', cross1: 'L', partial: 'waiting_cross2' });
  });

  it('keeps a complete block and the spaces within street names', () => {
    expect(parseCubanAddress(prefix + ' L y Carlos III  ')).toEqual({ main: '23', cross1: 'L', cross2: 'Carlos III' });
  });
});
