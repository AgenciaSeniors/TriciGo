// ============================================================
// Driver "Responder a disputa" (app/trip/dispute-respond/[disputeId].tsx):
// the disabled "Enviar respuesta" button says what is missing (TG-100).
// ============================================================

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { disputeService } from '@tricigo/api';
import { getButton, getField, isDisabled, renderScreen, typeInto, waitFor } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { setSearchParams } from '@tricigo/screen-test/expo-router';
import DisputeRespondScreen from '../../../app/trip/dispute-respond/[disputeId]';

// Screen bg="lightPrimary" stays light when NativeWind switches to dark.
vi.mock('nativewind', () => ({
  useColorScheme: () => ({ colorScheme: 'dark' }),
}));

const SEND = 'Enviar respuesta';
const live = () => document.querySelector('[aria-live="polite"]')?.textContent ?? '';

beforeEach(() => {
  setSearchParams({ disputeId: 'dispute-1' });
  vi.spyOn(disputeService, 'getDisputeById').mockResolvedValue({
    id: 'dispute-1',
    reason: 'wrong_fare',
    description: 'Me cobró de más',
    ride_final_fare_trc: null,
  } as never);
});

describe('dispute response: the disabled button says what is missing', () => {
  it('asks for the response until the driver writes one', async () => {
    await renderScreen(DisputeRespondScreen);
    await waitFor(() => getButton(SEND));
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('dispute.response_missing', { ns: 'driver' }));
    const reason = document.querySelector('[aria-live="polite"] > *');
    expect(getComputedStyle(reason!).color).toBe('rgb(82, 82, 82)');

    await typeInto(getField(tr('dispute.respond_placeholder', { ns: 'driver' })), '   ');
    expect(isDisabled(getButton(SEND))).toBe(true);
    expect(live()).toBe(tr('dispute.response_missing', { ns: 'driver' }));

    await typeInto(getField(tr('dispute.respond_placeholder', { ns: 'driver' })), 'El viaje fue más largo por un desvío.');
    expect(isDisabled(getButton(SEND))).toBe(false);
    expect(live()).toBe('');
  });
});
