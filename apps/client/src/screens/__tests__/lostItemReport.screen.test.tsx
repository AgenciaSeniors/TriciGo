// ============================================================
// Rider "Reportar objeto perdido" (app/ride/lost-item/[rideId].tsx): the
// disabled "Enviar reporte" button says what is still missing (TG-100).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getButton, getByText, getField, isDisabled, press, renderScreen, screenText, typeInto } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import LostItemReportScreen from '../../../app/ride/lost-item/[rideId]';

vi.mock('@tricigo/api/hooks/useFeatureFlag', () => ({ useFeatureFlag: () => true }));

const SEND = 'Enviar reporte';
const live = () => document.querySelector('[aria-live="polite"]')?.textContent ?? '';

beforeEach(() => {
  setSearchParams({ rideId: 'ride-1', driverId: 'driver-1' });
});

describe('lost item report: the disabled button says what is missing', () => {
  it('asks for both until the rider picks a category and writes a description', async () => {
    await renderScreen(LostItemReportScreen);
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('lost_found.missing_category_and_description', { ns: 'rider' }));

    // The category tiles have no button role yet, so the test presses their label.
    await press(getByText(tr('lost_found.category_phone', { ns: 'rider' })));
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('lost_found.missing_description', { ns: 'rider' }));

    await typeInto(getField(tr('lost_found.description_placeholder', { ns: 'rider' })), 'Un teléfono negro');
    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(live()).toBe('');
    expect(screenText()).not.toContain(tr('lost_found.missing_description', { ns: 'rider' }));
  });

  it('asks only for the category once there is a description', async () => {
    await renderScreen(LostItemReportScreen);
    await typeInto(getField(tr('lost_found.description_placeholder', { ns: 'rider' })), 'Una mochila azul');
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('lost_found.missing_category', { ns: 'rider' }));
  });

  it('a blank description still counts as missing', async () => {
    await renderScreen(LostItemReportScreen);
    await press(getByText(tr('lost_found.category_keys', { ns: 'rider' })));
    await typeInto(getField(tr('lost_found.description_placeholder', { ns: 'rider' })), '   ');
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('lost_found.missing_description', { ns: 'rider' }));
  });
});
