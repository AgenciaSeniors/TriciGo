import { useEffect, useRef, useState, useCallback } from 'react';
import { triggerHaptic, playSound } from '@tricigo/utils';
import { scheduleLocalNotification } from '@/services/push.service';
import i18next from 'i18next';
import { rideCopyKey } from '@/lib/deliveryCopy';

interface UseProximityAlertParams {
  /** Current ride ID — resets dedup refs when it changes */
  rideId: string | null;
  /** Current ride status */
  rideStatus: string | null;
  /** Real-time ETA in minutes (from useETA or Mapbox route) */
  etaMinutes: number | null;
  /** Driver name for notification body */
  driverName: string | null;
  /** A delivery: the dropoff notice talks about the package, not the rider (QA R9-05). */
  isDelivery?: boolean;
}

interface ProximityAlertState {
  showPickupBanner: boolean;
  showDropoffBanner: boolean;
  dismissPickupBanner: () => void;
  dismissDropoffBanner: () => void;
}

/**
 * Pickup copy for the notification. No minutes (TG-107): it fires at 2 minutes or less, and a
 * fixed "a ~2 minutos" stayed in the tray while the screen counted down to "~1 min".
 */
export function getDriverApproachingMessage(driverName: string | null | undefined) {
  const name = driverName?.trim();
  return name
    ? { key: 'ride.driver_approaching_body' as const, options: { name } }
    : { key: 'ride.driver_approaching_body_no_name' as const, options: {} };
}

/**
 * Pickup copy for the in-app banner. It has no minutes of its own: the banner's
 * badge shows the live figure, and a fixed "~2 minutos" next to it was a second,
 * different figure (TG-71).
 */
export function getDriverApproachingBannerMessage(driverName: string | null | undefined) {
  const name = driverName?.trim();
  return name
    ? { key: 'ride.driver_approaching_banner_body' as const, options: { name } }
    : { key: 'ride.driver_approaching_banner_body_no_name' as const, options: {} };
}

/**
 * Dropoff proximity copy, shared by the notification and the in-app banner. On a delivery
 * the sender is usually not in the car, so it talks about the package (QA R9-05).
 */
export function getDestinationApproachingMessage(isDelivery: boolean) {
  return {
    title: rideCopyKey('ride.approaching_destination_title', isDelivery),
    body: rideCopyKey('ride.approaching_destination_body', isDelivery),
    /** The banner's body has no minutes: its badge shows the live figure (TG-71). */
    bannerBody: rideCopyKey('ride.approaching_destination_banner_body', isDelivery),
  };
}

/** The statuses each banner belongs to. Once the ride moves on, the banner goes (TG-71). */
const PICKUP_BANNER_STATUSES = new Set(['accepted', 'driver_en_route']);
const DROPOFF_BANNER_STATUSES = new Set(['in_progress']);

const PROXIMITY_ETA_THRESHOLD = 2; // minutes
const BANNER_AUTO_DISMISS_MS = 15_000;

/**
 * Client-side proximity detection hook.
 * Watches ETA and triggers local notification + haptic + in-app banner
 * when driver is within ~2 minutes of pickup or destination.
 *
 * Works alongside the server-side DB trigger (check_proximity_notification)
 * which sends push notifications. The server covers background cases;
 * this hook provides immediate in-app feedback.
 */
export function useProximityAlert({
  rideId,
  rideStatus,
  etaMinutes,
  driverName,
  isDelivery = false,
}: UseProximityAlertParams): ProximityAlertState {
  const [showPickupBanner, setShowPickupBanner] = useState(false);
  const [showDropoffBanner, setShowDropoffBanner] = useState(false);

  const pickupNotifiedRef = useRef(false);
  const dropoffNotifiedRef = useRef(false);
  const pickupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dropoffTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Reset dedup refs when ride changes
  useEffect(() => {
    pickupNotifiedRef.current = false;
    dropoffNotifiedRef.current = false;
    setShowPickupBanner(false);
    setShowDropoffBanner(false);
    if (pickupTimerRef.current) clearTimeout(pickupTimerRef.current);
    if (dropoffTimerRef.current) clearTimeout(dropoffTimerRef.current);
  }, [rideId]);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (pickupTimerRef.current) clearTimeout(pickupTimerRef.current);
      if (dropoffTimerRef.current) clearTimeout(dropoffTimerRef.current);
    };
  }, []);

  // A banner belongs to its leg. Moved on by SQL or by a fast driver, the ride
  // used to keep "Conductor cerca" up next to "Tu conductor llegó" (TG-71).
  const inPickupLeg = rideStatus != null && PICKUP_BANNER_STATUSES.has(rideStatus);
  const inDropoffLeg = rideStatus != null && DROPOFF_BANNER_STATUSES.has(rideStatus);
  useEffect(() => {
    if (inPickupLeg) return;
    setShowPickupBanner(false);
    if (pickupTimerRef.current) {
      clearTimeout(pickupTimerRef.current);
      pickupTimerRef.current = null;
    }
  }, [inPickupLeg]);
  useEffect(() => {
    if (inDropoffLeg) return;
    setShowDropoffBanner(false);
    if (dropoffTimerRef.current) {
      clearTimeout(dropoffTimerRef.current);
      dropoffTimerRef.current = null;
    }
  }, [inDropoffLeg]);

  // Watch ETA for proximity triggers
  useEffect(() => {
    if (etaMinutes === null || etaMinutes <= 0 || !rideId) return;

    // ─── Pickup proximity: driver approaching passenger ───
    if (
      (rideStatus === 'accepted' || rideStatus === 'driver_en_route') &&
      etaMinutes <= PROXIMITY_ETA_THRESHOLD &&
      !pickupNotifiedRef.current
    ) {
      pickupNotifiedRef.current = true;
      triggerHaptic('medium');
      playSound('driver_arrived');
      const message = getDriverApproachingMessage(driverName);
      scheduleLocalNotification(
        i18next.t('ride.driver_approaching_title', { ns: 'rider' }),
        i18next.t(message.key, { ns: 'rider', ...message.options }),
      );
      setShowPickupBanner(true);

      // Auto-dismiss banner
      pickupTimerRef.current = setTimeout(() => {
        setShowPickupBanner(false);
      }, BANNER_AUTO_DISMISS_MS);
    }

    // ─── Dropoff proximity: approaching destination ───
    if (
      rideStatus === 'in_progress' &&
      etaMinutes <= PROXIMITY_ETA_THRESHOLD &&
      !dropoffNotifiedRef.current
    ) {
      dropoffNotifiedRef.current = true;
      triggerHaptic('medium');
      const dropoffCopy = getDestinationApproachingMessage(isDelivery);
      scheduleLocalNotification(
        i18next.t(dropoffCopy.title, { ns: 'rider' }),
        i18next.t(dropoffCopy.body, { ns: 'rider' }),
      );
      setShowDropoffBanner(true);

      // Auto-dismiss banner
      dropoffTimerRef.current = setTimeout(() => {
        setShowDropoffBanner(false);
      }, BANNER_AUTO_DISMISS_MS);
    }
  }, [etaMinutes, rideStatus, rideId, driverName, isDelivery]);

  const dismissPickupBanner = useCallback(() => {
    setShowPickupBanner(false);
    if (pickupTimerRef.current) {
      clearTimeout(pickupTimerRef.current);
      pickupTimerRef.current = null;
    }
  }, []);

  const dismissDropoffBanner = useCallback(() => {
    setShowDropoffBanner(false);
    if (dropoffTimerRef.current) {
      clearTimeout(dropoffTimerRef.current);
      dropoffTimerRef.current = null;
    }
  }, []);

  return {
    // Gated here too, so the render where the status changes already hides it.
    showPickupBanner: showPickupBanner && inPickupLeg,
    showDropoffBanner: showDropoffBanner && inDropoffLeg,
    dismissPickupBanner,
    dismissDropoffBanner,
  };
}
