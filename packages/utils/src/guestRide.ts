import { isValidContactPhone, normalizeContactPhone } from './contactPhone';

export interface GuestRideContact {
  name: string;
  phone: string;
}

export function normalizeGuestRideName(raw: string): string | null {
  if (/[\p{Cc}]/u.test(raw)) return null;
  const name = raw.trim().replace(/\s+/gu, ' ');
  return name && Array.from(name).length <= 60 ? name : null;
}

export function guestRideContactError({ name, phone }: GuestRideContact): 'invalid_name' | 'invalid_phone' | null {
  if (!normalizeGuestRideName(name)) return 'invalid_name';
  return isValidContactPhone(phone) ? null : 'invalid_phone';
}

export function guestRideFields(contact: GuestRideContact | null) {
  return contact ? {
    requester_rides_along: false as const,
    passenger_name: normalizeGuestRideName(contact.name) ?? '',
    passenger_phone: normalizeContactPhone(contact.phone),
  } : {};
}

export function allowsGuestRide(options: {
  cargo?: boolean;
  scheduled?: boolean;
  shared?: boolean;
  split?: boolean;
  corporate?: boolean;
  paymentMethod: string;
}): boolean {
  return !options.cargo && !options.scheduled && !options.shared && !options.split && !options.corporate
    && (options.paymentMethod === 'cash' || options.paymentMethod === 'tricicoin');
}
