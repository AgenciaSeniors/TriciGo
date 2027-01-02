// Screen tests — stand-in for expo-location. The phone has location permission
// and stands at El Capitolio, La Habana, until a test says otherwise with
// setFakeLocation / setLocationPermission (setup-native.ts resets both).
import { vi } from 'vitest';

export enum PermissionStatus {
  DENIED = 'denied',
  GRANTED = 'granted',
  UNDETERMINED = 'undetermined',
}

export enum Accuracy {
  Lowest = 1,
  Low = 2,
  Balanced = 3,
  High = 4,
  Highest = 5,
  BestForNavigation = 6,
}

export interface LocationObject {
  coords: {
    latitude: number;
    longitude: number;
    altitude: number | null;
    accuracy: number | null;
    altitudeAccuracy: number | null;
    heading: number | null;
    speed: number | null;
  };
  timestamp: number;
  mocked?: boolean;
}

export interface LocationSubscription {
  remove(): void;
}

const CAPITOLIO = { latitude: 23.1352, longitude: -82.3597 };

let position = { ...CAPITOLIO };
let permission: PermissionStatus = PermissionStatus.GRANTED;

/** Where the fake phone is. */
export function setFakeLocation(latitude: number, longitude: number): void {
  position = { latitude, longitude };
}

/** What the fake phone answers when asked for location permission. */
export function setLocationPermission(status: PermissionStatus | 'granted' | 'denied' | 'undetermined'): void {
  permission = status as PermissionStatus;
}

export function resetFakeLocation(): void {
  position = { ...CAPITOLIO };
  permission = PermissionStatus.GRANTED;
}

function locationObject(): LocationObject {
  return {
    coords: {
      latitude: position.latitude,
      longitude: position.longitude,
      altitude: null,
      accuracy: 10,
      altitudeAccuracy: null,
      heading: null,
      speed: null,
    },
    timestamp: Date.now(),
  };
}

function permissionResponse() {
  const granted = permission === PermissionStatus.GRANTED;
  return {
    status: permission,
    granted,
    canAskAgain: permission !== PermissionStatus.DENIED,
    expires: 'never' as const,
    android: { accuracy: granted ? 'fine' : 'none' },
  };
}

function requirePermission() {
  if (permission !== PermissionStatus.GRANTED) {
    throw new Error('Not authorized to use location services');
  }
}

export const getForegroundPermissionsAsync = vi.fn(async () => permissionResponse());
export const requestForegroundPermissionsAsync = vi.fn(async () => permissionResponse());
export const getBackgroundPermissionsAsync = vi.fn(async () => permissionResponse());
export const requestBackgroundPermissionsAsync = vi.fn(async () => permissionResponse());
export const hasServicesEnabledAsync = vi.fn(async () => true);
export const getProviderStatusAsync = vi.fn(async () => ({
  locationServicesEnabled: true,
  backgroundModeEnabled: true,
  gpsAvailable: true,
  networkAvailable: true,
  passiveAvailable: true,
}));
export const getCurrentPositionAsync = vi.fn(async () => {
  requirePermission();
  return locationObject();
});
export const getLastKnownPositionAsync = vi.fn(async () =>
  permission === PermissionStatus.GRANTED ? locationObject() : null,
);
export const watchPositionAsync = vi.fn(
  async (_options: unknown, callback: (location: LocationObject) => void): Promise<LocationSubscription> => {
    requirePermission();
    callback(locationObject());
    return { remove: () => undefined };
  },
);
export const watchHeadingAsync = vi.fn(async (): Promise<LocationSubscription> => ({ remove: () => undefined }));
export const reverseGeocodeAsync = vi.fn(async () => []);
export const geocodeAsync = vi.fn(async () => []);
export const startLocationUpdatesAsync = vi.fn(async () => undefined);
export const stopLocationUpdatesAsync = vi.fn(async () => undefined);
export const hasStartedLocationUpdatesAsync = vi.fn(async () => false);
export const enableNetworkProviderAsync = vi.fn(async () => undefined);
