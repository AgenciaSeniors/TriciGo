// ============================================================
// Cargo dimensions have a full name (TG-315). The three fields show only a short
// placeholder ("L (cm)"), and that letter means length in Spanish and width in
// Portuguese. Each field is linked to its own hidden, localized name, the way a
// labelled Input is linked to its label. jsdom speaks nothing: this checks the
// link; TalkBack and VoiceOver are checked on a device.
// ============================================================

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { i18n } from '@tricigo/i18n';
import { driverService } from '@tricigo/api';
import { getByText, getField, press, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { installFakeSupabase, json } from '@tricigo/screen-test/fakeSupabase';
import type { Vehicle } from '@tricigo/types';
import { useOnboardingStore } from '@/stores/onboarding.store';
import { useDriverStore } from '@/stores/driver.store';
import { resetBicycleSupported } from '@/hooks/useBicycleSupported';
import VehicleInfoScreen from '../../../app/onboarding/vehicle-info';
import CargoSettingsScreen from '../../../app/profile/cargo-settings';

type Lang = 'es' | 'en' | 'pt';

const PLACEHOLDERS: Record<Lang, [string, string, string]> = {
  es: ['L (cm)', 'A (cm)', 'H (cm)'],
  en: ['L (cm)', 'W (cm)', 'H (cm)'],
  pt: ['C (cm)', 'L (cm)', 'A (cm)'],
};

const NAMES: Record<Lang, [string, string, string]> = {
  es: ['Largo máximo en centímetros', 'Ancho máximo en centímetros', 'Alto máximo en centímetros'],
  en: ['Maximum length in centimetres', 'Maximum width in centimetres', 'Maximum height in centimetres'],
  pt: ['Comprimento máximo em centímetros', 'Largura máxima em centímetros', 'Altura máxima em centímetros'],
};

/** The text of the element the field names as its label. */
function labelOf(field: HTMLElement): string | null {
  const id = field.getAttribute('aria-labelledby');
  return id ? (document.getElementById(id)?.textContent ?? null) : null;
}

async function checkDimensions(lang: Lang) {
  const cases = PLACEHOLDERS[lang].map((placeholder, i) => ({
    field: getField(placeholder) as HTMLInputElement,
    placeholder,
    name: NAMES[lang][i] as string,
    value: String(42 - i),
  }));
  for (const c of cases) {
    expect(labelOf(c.field)).toBe(c.name);
    expect(c.field.getAttribute('aria-label')).toBe(c.name);
    expect(c.field.getAttribute('placeholder')).toBe(c.placeholder);
  }
  for (const c of cases) await typeInto(c.field, c.value);
  for (const c of cases) {
    expect(c.field.value).toBe(c.value);
    expect(labelOf(c.field)).toBe(c.name);
  }
}

afterEach(async () => {
  await i18n.changeLanguage('es');
});

describe.each<Lang>(['es', 'en', 'pt'])('cargo dimension names in %s', (lang) => {
  beforeEach(async () => {
    await i18n.changeLanguage(lang);
  });

  it('sign-up: each dimension is linked to its own full name', async () => {
    installFakeSupabase().onPath('/rest/v1/', () => json([]));
    useOnboardingStore.getState().reset();
    resetBicycleSupported();
    await renderScreen(VehicleInfoScreen);
    await press(await waitFor(() => getByText(i18n.t('onboarding.bicicleta', { ns: 'driver' })), 3000));
    await checkDimensions(lang);
  });

  it('cargo settings: each dimension is linked to its own full name', async () => {
    installFakeSupabase().onPath('/rest/v1/', () => json([]));
    useDriverStore.setState({ profile: { id: 'driver-1' } as never });
    vi.spyOn(driverService, 'getVehicle').mockResolvedValue({
      id: 'vehicle-1',
      type: 'bicicleta',
      is_active: true,
      max_cargo_weight_kg: 10,
      max_cargo_length_cm: null,
      max_cargo_width_cm: null,
      max_cargo_height_cm: null,
      accepted_cargo_categories: ['documentos'],
    } as unknown as Vehicle);
    await renderScreen(CargoSettingsScreen);
    await waitFor(() => getField(PLACEHOLDERS[lang][0]), 3000);
    await checkDimensions(lang);
  });
});
