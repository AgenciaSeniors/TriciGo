import { describe, expect, it } from 'vitest';
import { ALL_PRESETS, HAVANA_PRESETS } from '@tricigo/utils';
import { presetAddress } from '../presetAddress';

describe('presetAddress', () => {
  it('keeps the place name before its street (TG-87)', () => {
    const parque = HAVANA_PRESETS.find((p) => p.label === 'Parque Central')!;
    expect(presetAddress(parque)).toBe('Parque Central, Paseo del Prado esq. San Rafael, La Habana Vieja');
  });

  it('does not repeat a name the address already starts with', () => {
    expect(presetAddress({ label: 'Plaza de la Revolución', address: 'Plaza de la Revolución' })).toBe('Plaza de la Revolución');
    expect(presetAddress({ label: 'Parque Céspedes', address: 'Parque Céspedes, Santiago de Cuba' })).toBe('Parque Céspedes, Santiago de Cuba');
  });

  it('every popular place names itself', () => {
    for (const preset of ALL_PRESETS) {
      expect(presetAddress(preset).startsWith(preset.label)).toBe(true);
    }
  });
});
