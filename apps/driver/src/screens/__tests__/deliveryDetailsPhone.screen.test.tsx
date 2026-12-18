import { Linking } from 'react-native';
import { expect, it, vi } from 'vitest';
import type { DeliveryDetails } from '@tricigo/api';
import { getButton, press, renderScreen, screenText } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { DeliveryDetailsCard } from '@/components/trip/DeliveryDetailsCard';

// 78123456 and 24123456: Cuban landlines saved before 00717, which the delivery
// form still accepts. They read as Cuban, not as +7 or +241 (TG-102).
it.each([
  ['5351234567', '+53 5123 4567'],
  ['+5351234567', '+53 5123 4567'],
  ['78123456', '+53 7812 3456'],
  ['24123456', '+53 2412 3456'],
])('shows a saved recipient phone %s as %s and dials its original value', async (phone, shown) => {
  const details: DeliveryDetails = {
    id: 'delivery-1',
    ride_id: 'ride-1',
    recipient_name: 'Contacto de prueba',
    recipient_phone: phone,
    package_description: 'Paquete de prueba',
    estimated_weight_kg: null,
    special_instructions: null,
    package_category: null,
    package_length_cm: null,
    package_width_cm: null,
    package_height_cm: null,
    client_accompanies: false,
    delivery_vehicle_type: null,
    pickup_photo_url: null,
    delivery_photo_url: null,
    delivery_otp: null,
    delivery_otp_validated_at: null,
    created_at: '2026-12-14T12:00:00Z',
  };
  const openURL = vi.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    await renderScreen(DeliveryDetailsCard, { details });

    expect(screenText()).toContain(shown);
    await press(getButton(`${tr('delivery.tap_to_call', { ns: 'driver' })} ${shown}`));
    expect(openURL).toHaveBeenCalledWith(`tel:${phone}`);
  } finally {
    openURL.mockRestore();
  }
});
