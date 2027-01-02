/**
 * Type-level contract for TG-419, checked by `tsc --noEmit` (this file is in the
 * client tsconfig but not in vitest's `*.test.ts` pattern, so it never runs).
 *
 * The «Revisar viaje» step and its ReviewingView were removed: since April the
 * vehicle, the price and the request all live on the selecting screen. If
 * 'reviewing' comes back into either type, the directives below become unused and
 * the type check fails.
 */
import type { RideFlowStep, useRideStore } from '../ride.store';

type BookingStep = ReturnType<typeof useRideStore.getState>['bookingStep'];

// @ts-expect-error 'reviewing' is no longer a ride flow step (TG-419).
export const removedFlowStep: RideFlowStep = 'reviewing';

// @ts-expect-error 'reviewing' is no longer a booking step (TG-419).
export const removedBookingStep: BookingStep = 'reviewing';
