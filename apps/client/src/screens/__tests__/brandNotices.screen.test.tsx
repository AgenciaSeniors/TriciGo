// ============================================================
// TG-103: the arrival banner and the trip progress are drawn in the brand colours.
//
// The banner was sky blue (pickup) and green (destination) with white text
// (2.4-3.3:1); the progress bar filled in sky blue; the ETA badge and the quick
// replies used Tailwind's oranges instead of Go Orange (#FF4D00).
// ============================================================

import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { colors } from '@tricigo/theme';
import { renderScreen } from '@tricigo/screen-test/dom';
import { tr } from '@tricigo/screen-test/i18n';
import { contrast, DARK_BACKGROUNDS, LIGHT_BACKGROUNDS, OFF_BRAND, over, sameColour } from './colour';

// The shared stub drops the icon colour; this one keeps it.
vi.mock('@expo/vector-icons', () => ({
  Ionicons: ({ name, color }: { name: string; color: string }) =>
    createElement('span', { 'data-icon': name, 'data-color': color, 'aria-hidden': true }),
}));

import { ArrivalBanner } from '@/components/ArrivalBanner';
import { TripProgressBar } from '@tricigo/ui/TripProgressBar';
import { ETABadge } from '@tricigo/ui/ETABadge';
import { QuickReplyBar } from '@tricigo/ui/QuickReplyBar';

/** Every element of the container that paints a background, with that colour. */
function backgrounds(container: HTMLElement): { el: HTMLElement; color: string }[] {
  return Array.from(container.querySelectorAll<HTMLElement>('*'))
    .map((el) => ({ el, color: window.getComputedStyle(el).backgroundColor }))
    .filter(({ color }) => color !== '' && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)');
}

function expectNoOffBrand(colours: string[]) {
  for (const c of colours) for (const off of Object.values(OFF_BRAND)) expect(sameColour(c, off)).toBe(false);
}

describe('arrival banner (TG-103)', () => {
  async function renderBanner(type: 'pickup_arrival' | 'destination_arrival') {
    const { container } = await renderScreen(() => (
      <ArrivalBanner type={type} driverName="Carlos H." vehicleDescription="Triciclo · ABC-123" onDismiss={() => undefined} />
    ));
    const icon = container.querySelector<HTMLElement>('[data-icon]')!;
    const painted = backgrounds(container);
    expect(painted).toHaveLength(1);
    const banner = painted[0]!;
    return { container, icon, banner, style: window.getComputedStyle(banner.el) };
  }

  it.each(['pickup_arrival', 'destination_arrival'] as const)('%s: Trici Black with a Go Orange bar and icon', async (type) => {
    const { icon, banner, style } = await renderBanner(type);
    expect(sameColour(banner.color, colors.brand.black)).toBe(true);
    expect(sameColour(style.borderLeftColor, colors.brand.orange)).toBe(true);
    expect(sameColour(icon.dataset.color!, colors.brand.orange)).toBe(true);
    expectNoOffBrand([banner.color, style.borderLeftColor, icon.dataset.color!]);
  });

  it('the two arrivals are told apart by icon and title, not by colour', async () => {
    const pickup = await renderBanner('pickup_arrival');
    const pickupIcon = pickup.icon.dataset.icon;
    const pickupBg = pickup.banner.color;
    expect(pickup.container.textContent).toContain(tr('ride.pickup_arrival_title', { ns: 'rider' }));

    const destination = await renderBanner('destination_arrival');
    expect(destination.container.textContent).toContain(tr('ride.arrived_at_destination_title', { ns: 'rider' }));
    expect(sameColour(destination.banner.color, pickupBg)).toBe(true);
    expect([pickupIcon, destination.icon.dataset.icon]).toEqual(['car-outline', 'checkmark-circle-outline']);
  });

  it('title and body read at 4.5:1 or more, the icon and the bar at 3:1 or more', async () => {
    const { container, icon, banner, style } = await renderBanner('pickup_arrival');
    const texts = Array.from(container.querySelectorAll<HTMLElement>('[dir="auto"]'));
    expect(texts.map((t) => t.textContent)).toEqual([
      tr('ride.pickup_arrival_title', { ns: 'rider' }),
      tr('ride.pickup_arrival_body', { ns: 'rider', name: 'Carlos H.', vehicle: 'Triciclo · ABC-123' }),
    ]);
    for (const t of texts) {
      const color = over(window.getComputedStyle(t).color, banner.color);
      expect(contrast(color, banner.color)).toBeGreaterThanOrEqual(4.5);
    }
    expect(contrast(icon.dataset.color!, banner.color)).toBeGreaterThanOrEqual(3);
    // The bar is the banner's edge on the map, light or dark.
    for (const screen of [...LIGHT_BACKGROUNDS, ...DARK_BACKGROUNDS]) {
      expect(contrast(style.borderLeftColor, screen)).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('trip progress bar (TG-103)', () => {
  it('fills in Go Orange', async () => {
    const { container } = await renderScreen(() => (
      <TripProgressBar progressPercent={40} distanceRemainingKm="3.2" etaMinutes={8} arrivalTime="3:45pm" />
    ));
    const painted = backgrounds(container).map((b) => b.color);
    expect(painted.filter((c) => sameColour(c, colors.brand.orange))).toHaveLength(1);
    expectNoOffBrand(painted);
  });
});

describe('ETA badge (TG-103)', () => {
  it.each(['light', 'dark'] as const)('%s: the clock icon is Go Orange', async (variant) => {
    const { container } = await renderScreen(() => <ETABadge label="Llega en ~5 min" variant={variant} />);
    const icon = container.querySelector<HTMLElement>('[data-icon]')!;
    expect(icon.dataset.icon).toBe('time-outline');
    expect(sameColour(icon.dataset.color!, colors.brand.orange)).toBe(true);
  });

  it('the hourglass while it recalculates is Go Orange too', async () => {
    const { container } = await renderScreen(() => <ETABadge label="Llega en ~5 min" variant="light" isCalculating />);
    const icon = container.querySelector<HTMLElement>('[data-icon]')!;
    expect(icon.dataset.icon).toBe('hourglass-outline');
    expect(sameColour(icon.dataset.color!, colors.brand.orange)).toBe(true);
  });
});

describe('quick replies (TG-103)', () => {
  it.each(['light', 'dark'] as const)('%s: the reply icons are Go Orange', async (variant) => {
    const replies = [
      { key: 'here', icon: 'location-outline', label: 'Ya estoy aquí' },
      { key: 'wait', icon: 'time-outline', label: 'Espérame un momento' },
    ];
    const { container } = await renderScreen(() => <QuickReplyBar replies={replies} onPress={() => undefined} variant={variant} />);
    const icons = Array.from(container.querySelectorAll<HTMLElement>('[data-icon]'));
    expect(icons.map((i) => i.dataset.icon)).toEqual(['location-outline', 'time-outline']);
    for (const icon of icons) expect(sameColour(icon.dataset.color!, colors.brand.orange)).toBe(true);
  });
});
