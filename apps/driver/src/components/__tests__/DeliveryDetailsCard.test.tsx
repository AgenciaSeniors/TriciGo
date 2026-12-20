import { expect, it } from 'vitest';
import type { DeliveryDetails } from '@tricigo/api';
import { getByText, queryAllByText, renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, hex, over, parseColor, type Rgba } from '../../screens/__tests__/support/nativewindColors';
import { DeliveryDetailsCard } from '../trip/DeliveryDetailsCard';

const details: DeliveryDetails = {
  id: 'fixture',
  ride_id: 'fixture',
  recipient_name: 'Contacto de prueba',
  recipient_phone: '00000000',
  package_description: 'Sobre de prueba',
  estimated_weight_kg: 1,
  special_instructions: null,
  package_category: 'documentos',
  package_length_cm: null,
  package_width_cm: null,
  package_height_cm: null,
  client_accompanies: true,
  delivery_vehicle_type: null,
  pickup_photo_url: null,
  delivery_photo_url: null,
  delivery_otp: null,
  delivery_otp_validated_at: null,
  created_at: '2026-12-19T12:00:00Z',
};

// The accompanying customer chip is translucent over an opaque map card.
function background(node: HTMLElement | null): Rgba {
  if (!node) throw new Error('No opaque background behind the label');
  const color = parseColor(node.style.backgroundColor);
  if (!color) return background(node.parentElement);
  return color.a === 1 ? color : over(color, background(node.parentElement));
}

it.each([true, false])('keeps delivery labels legible with client_accompanies=%s', async accompanies => {
  await renderScreen(DeliveryDetailsCard, { details: { ...details, client_accompanies: accompanies } });
  const chip = tr('delivery.client_accompanies', { ns: 'driver' });
  expect(queryAllByText(chip)).toHaveLength(accompanies ? 1 : 0);
  const labels = [tr('delivery.package_description', { ns: 'driver' }), details.package_description];
  if (accompanies) labels.push(chip);

  for (const label of labels) {
    const node = getByText(label);
    const bg = background(node);
    const ink = over(parseColor(node.style.color)!, bg);
    expect.soft(contrast(ink, bg), `${label}: ${hex(ink)} on ${hex(bg)}`).toBeGreaterThanOrEqual(4.5);
  }
});
