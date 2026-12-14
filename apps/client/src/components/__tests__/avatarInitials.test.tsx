import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { press, renderScreen, waitFor } from '@tricigo/screen-test/dom';
import { emptyRestResponse, installFakeSupabase, json, restRowsResponse } from '@tricigo/screen-test/fakeSupabase';
import { Avatar } from '@tricigo/ui/Avatar';
import type { DriverAcceptedBroadcast, SearchingDriverPresence } from '@tricigo/types';
import { AcceptedDriverCard } from '@/components/AcceptedDriverCard';
import { ArrivalCard } from '@/components/ArrivalCard';
import { DriverInfoMiniCard } from '@/components/DriverInfoMiniCard';
import { DriverProfileScreen } from '@/components/DriverProfileScreen';
import { useRideStore } from '@/stores/ride.store';
import { useAuthStore } from '@/stores/auth.store';

// TG-104: the same person showed up as "M" or "MP", on #FF4D00 or on #F97316.
// The shared Avatar now takes its initials from @tricigo/utils (two letters
// when there are two names) and always sits on the brand orange, and the
// rider's driver cards draw that Avatar instead of their own circle.

const BRAND_ORANGE = 'rgb(255, 77, 0)'; // #FF4D00
const WHITE = 'rgb(255, 255, 255)';
const BRAND_BLACK = 'rgb(17, 17, 17)'; // #111111

it('shows the same avatar when the rider opens the driver profile', async () => {
  const rider = { id: '11111111-1111-4111-8111-111111111111', full_name: 'Rider Test',
    phone: '+5350000001', role: 'customer', is_active: true };
  const rideId = '33333333-3333-4333-8333-333333333333';
  const driverUserId = '55555555-5555-4555-8555-555555555555';
  const driverProfileId = '44444444-4444-4444-8444-444444444444';
  const previousAuth = useAuthStore.getState();
  const previousRide = useRideStore.getState();
  const backend = installFakeSupabase();
  backend.onPath('/rest/v1/', (req) => emptyRestResponse(req));
  backend.onPath('/rest/v1/rpc/', () => json(null));
  backend.onPath('/rest/v1/rides', (req) => restRowsResponse(req, [{
    id: rideId, customer_id: rider.id, driver_id: driverProfileId,
    status: 'completed', created_at: '2026-01-06T14:30:00Z',
  }]));
  backend.onPath('/rest/v1/rpc/get_assigned_driver_info', () => json([]));
  backend.onPath('/rest/v1/rpc/get_finished_ride_driver', () => json([{
    driver_user_id: driverUserId, driver_display_name: 'Mara P.',
  }]));
  try {
    useAuthStore.getState().setUser(rider as never);
    // Profile data must come from the selected ride, even when the store has a stale name.
    useRideStore.setState({ activeRide: null, rideWithDriver: {
      id: rideId, driver_user_id: driverUserId, driver_name: 'Wrong Store', driver_avatar_url: null,
    } as never });
    await backend.signIn(rider);
    const { container, unmount } = await renderScreen(DriverProfileScreen, { driverUserId, rideId });
    await waitFor(() => {
      expect(circles(container).find((circle) => circle.text === 'MP')?.background).toBe(BRAND_ORANGE);
    });
    expect(circles(container).some((circle) => circle.text === 'WS')).toBe(false);
    await unmount();
  } finally {
    useAuthStore.setState(previousAuth);
    useRideStore.setState(previousRide);
  }
}, 30_000);

interface Circle {
  text: string;
  color: string;
  background: string;
  fontSize: number;
  fontWeight: string;
}

/** The initials circles on screen: the text and the circle behind it. */
function circles(root: ParentNode = document.body): Circle[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[dir="auto"]'))
    .filter((el) => {
      const box = el.parentElement?.style;
      return !!box?.backgroundColor && !!box.width && box.width === box.height;
    })
    .map((el) => ({
      text: el.textContent ?? '',
      color: el.style.color,
      background: el.parentElement!.style.backgroundColor,
      fontSize: parseFloat(el.style.fontSize),
      fontWeight: el.style.fontWeight,
    }));
}

async function avatar(name: string, size = 56): Promise<Circle> {
  const { container } = await renderScreen(() => <Avatar name={name} size={size} />);
  const found = circles(container);
  expect(found).toHaveLength(1);
  return found[0]!;
}

function luminance(rgb: string): number {
  const [r, g, b] = rgb.match(/\d+/g)!.map((v) => {
    const c = Number(v) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

describe('Avatar: one rule for initials, on the brand orange', () => {
  it('two names give two letters: "María Pérez" → MP, on #FF4D00 (was #F97316)', async () => {
    const c = await avatar('María Pérez');
    expect(c.text).toBe('MP');
    expect(c.background).toBe(BRAND_ORANGE);
  });

  it('one name gives one letter, as the cards always showed: "María" → M (was MA)', async () => {
    expect((await avatar('María')).text).toBe('M');
    expect((await avatar('  ana   lópez  ')).text).toBe('AL');
  });

  it('every person gets the same orange, not a colour picked from the name', async () => {
    for (const name of ['María', 'Miguel Pérez', 'Yanelis Rodríguez', 'Carlos', 'Ana López']) {
      expect((await avatar(name)).background, name).toBe(BRAND_ORANGE);
    }
  });

  it('the initials meet WCAG AA on the orange at every size the apps use', async () => {
    for (const size of [30, 40, 44, 48, 52, 56, 58, 60, 62, 64, 96]) {
      const c = await avatar('María Pérez', size);
      const ratio = contrast(c.color, c.background);
      const largeText = c.fontSize >= 18.66 && Number(c.fontWeight) >= 700;
      expect(ratio, `${size} px: ${c.color} at ${c.fontSize} px`).toBeGreaterThanOrEqual(largeText ? 3 : 4.5);
      // White wherever it is readable, as on the app icon; brand black below that.
      expect(c.color, `${size} px`).toBe(size >= 49 ? WHITE : BRAND_BLACK);
    }
  });

  it('a blank name shows the person icon, not an empty orange circle', async () => {
    const { container } = await renderScreen(() => <Avatar name="   " size={48} />);
    expect(circles(container).filter((c) => c.background === BRAND_ORANGE)).toEqual([]);
    expect(container.querySelector('[data-icon="Ionicons:person-circle"]')).not.toBeNull();
  });

  it('uses the same initials when names are separated by pasted whitespace', async () => {
    expect((await avatar('  Mara\tPerez  ')).text).toBe('MP');
  });

  it('keeps the camera outside the clipped circle and inside the photo button', async () => {
    const onPress = vi.fn();
    const { container } = await renderScreen(() => (
      <Avatar name="Mara Perez" size={96} showEditBadge onPress={onPress} />
    ));
    const camera = container.querySelector<HTMLElement>('[data-icon="Ionicons:camera"]')!;
    const badge = camera.parentElement!;
    const circle = badge.previousElementSibling as HTMLElement;
    const style = getComputedStyle(circle);
    expect([style.borderTopLeftRadius, style.borderTopRightRadius, style.borderBottomLeftRadius, style.borderBottomRightRadius])
      .toEqual(['48px', '48px', '48px', '48px']);
    expect([style.overflowX, style.overflowY]).toEqual(['hidden', 'hidden']);
    expect(circle.contains(camera)).toBe(false);
    expect(badge.style.position).toBe('absolute');
    await press(camera);
    expect(onPress).toHaveBeenCalledOnce();
  });
});

const driverAccepted: DriverAcceptedBroadcast = {
  type: 'driver_accepted',
  driverId: 'd-1',
  name: 'María Pérez',
  avatarUrl: null,
  vehicleType: 'triciclo',
  rating: 4.8,
  location: { latitude: 23.13, longitude: -82.36 },
  vehicleMake: null,
  vehicleModel: null,
  vehicleColor: null,
  vehiclePlate: null,
};

function presence(driverId: string, name: string): SearchingDriverPresence {
  return {
    driverId,
    name,
    avatarUrl: null,
    vehicleType: 'triciclo',
    rating: 4.8,
    location: { latitude: 23.13, longitude: -82.36 },
    joinedAt: 0,
  };
}

describe("The rider's driver cards draw the same avatar", () => {
  it('AcceptedDriverCard', async () => {
    await renderScreen(() => <AcceptedDriverCard driver={driverAccepted} onAnimationComplete={vi.fn()} />);
    expect(circles()).toEqual([expect.objectContaining({ text: 'MP', background: BRAND_ORANGE, color: WHITE })]);
  });

  it('ArrivalCard (was translucent white)', async () => {
    await renderScreen(() => <ArrivalCard driverName="María Pérez" onDismiss={vi.fn()} />);
    expect(circles()).toEqual([expect.objectContaining({ text: 'MP', background: BRAND_ORANGE, color: WHITE })]);
  });

  it('DriverInfoMiniCard, one driver (hero) and several (chips)', async () => {
    const one = await renderScreen(() => (
      <DriverInfoMiniCard drivers={[presence('d-1', 'María Pérez')]} isSearching />
    ));
    expect(circles(one.container)).toEqual([
      expect.objectContaining({ text: 'MP', background: BRAND_ORANGE, color: WHITE }),
    ]);
    await one.unmount();

    await renderScreen(() => (
      <DriverInfoMiniCard drivers={[presence('d-1', 'María Pérez'), presence('d-2', 'Carlos')]} isSearching />
    ));
    expect(circles()).toEqual([
      expect.objectContaining({ text: 'MP', background: BRAND_ORANGE, color: BRAND_BLACK }),
      expect.objectContaining({ text: 'C', background: BRAND_ORANGE, color: BRAND_BLACK }),
    ]);
  });

  it('the cards keep the avatar out of the screen reader: the name is already next to it', async () => {
    await renderScreen(() => <ArrivalCard driverName="María Pérez" onDismiss={vi.fn()} />);
    await renderScreen(() => <AcceptedDriverCard driver={driverAccepted} onAnimationComplete={vi.fn()} />);
    await renderScreen(() => <DriverInfoMiniCard drivers={[presence('d-1', 'María Pérez')]} isSearching />);
    expect(document.querySelectorAll('[aria-label$="avatar"]')).toHaveLength(0);
  });
});
