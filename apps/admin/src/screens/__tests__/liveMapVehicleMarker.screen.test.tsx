// The vehicle on the panel's live map (TG-8): every vehicle type has its file,
// and the file is fitted into the badge, not stretched to it. The markers are as
// narrow as each vehicle, with no margin to make them square.

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { renderScreen } from '@tricigo/screen-test/dom';
import type { VehicleType } from '@tricigo/types';

const drawn = vi.hoisted(() => ({ html: '' }));
vi.mock('react-leaflet', () => ({
  Marker: ({ icon }: { icon: { options: { html?: string | false | HTMLElement } } }) => {
    drawn.html = String(icon.options.html);
    return null;
  },
}));

import DriverVehicleMarker from '@/app/live-map/DriverVehicleMarker';
import { markerSizeForZoom } from '@/app/live-map/markerSize';

const PUBLIC = join(__dirname, '..', '..', '..', 'public');
const VEHICLES = Object.keys({
  triciclo: true, moto: true, auto: true, confort: true, bicicleta: true,
} satisfies Record<VehicleType, true>) as VehicleType[];

async function vehicleImage(vehicleType: VehicleType): Promise<HTMLImageElement> {
  const screen = await renderScreen(DriverVehicleMarker, {
    lat: 23.13, lng: -82.36, vehicleType, color: '#16a34a', heading: 90, size: markerSizeForZoom(16),
  });
  const badge = document.createElement('div');
  badge.innerHTML = drawn.html;
  await screen.unmount();
  return badge.querySelector('img')!;
}

describe('live map: the vehicle on the badge', () => {
  it('ships the file of every vehicle a driver can register', async () => {
    for (const vehicle of VEHICLES) {
      const src = (await vehicleImage(vehicle)).getAttribute('src')!;
      expect(src).toBe(`/vehicles/${vehicle}.png`);
      expect(existsSync(join(PUBLIC, ...src.split('/').filter(Boolean))), src).toBe(true);
    }
  });

  it('fits the vehicle in its square, turned to where it goes, without stretching it', async () => {
    for (const vehicle of VEHICLES) {
      const { style } = await vehicleImage(vehicle);
      expect([style.width, style.height], vehicle).toEqual(['30px', '30px']);
      expect(style.objectFit, vehicle).toBe('contain');
      expect(style.transform, vehicle).toBe('rotate(90deg)');
    }
  });
});
