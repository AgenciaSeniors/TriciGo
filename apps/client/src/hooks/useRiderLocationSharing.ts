import { useEffect, useRef } from 'react';
import * as Location from 'expo-location';
import { getSupabaseClient, realtimeStatusLogger } from '@tricigo/api';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { useAuthStore } from '@/stores/auth.store';
import { useRideStore } from '@/stores/ride.store';
import { noteUnaskedFix } from '@/lib/latestPosition';

/**
 * Shares the rider's location via Supabase Realtime broadcast during
 * the pickup phase of a ride. The driver app subscribes to this channel
 * to show the rider's pin on the map.
 *
 * Active when: flowStep is 'searching', 'active' AND ride status is
 * 'accepted' or 'arrived_at_pickup' (i.e., driver is coming to pick up).
 *
 * Stops when: ride moves to 'in_progress', 'completed', 'canceled', or idle.
 */
export function useRiderLocationSharing() {
  const userId = useAuthStore((s) => s.user?.id);
  // Two rides are followed while the switch is on or a guest ride exists (B2: off only stops new guest bookings).
  const dual = useRideStore((s) => s.guestRidesEnabled || s.trackingRideSlots);
  const activeRide = useRideStore((s) => dual
    ? Object.values(s.activeRidesById).find((ride) => ride.customer_id === userId && ride.requester_rides_along !== false)
    : s.activeRide);
  const flowStep = useRideStore((s) => dual ? null : s.flowStep);
  const subscriptionRef = useRef<Location.LocationSubscription | null>(null);
  const channelRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    const rideId = activeRide?.id;
    const rideStatus = activeRide?.status;

    // Only share location during pickup phase
    const shouldShare =
      !!rideId &&
      !!userId && activeRide?.requester_rides_along !== false &&
      (dual || flowStep === 'searching' || flowStep === 'active') &&
      (rideStatus === 'searching' || rideStatus === 'accepted' || rideStatus === 'arrived_at_pickup'
        || (dual && rideStatus === 'driver_en_route'));

    if (!shouldShare) {
      // Cleanup
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      if (channelRef.current) {
        channelRef.current.unsubscribe();
        channelRef.current = null;
      }
      return;
    }

    let cancelled = false;

    async function startSharing() {
      try {
        // Check location permissions (should already be granted from address search)
        const { status } = await Location.getForegroundPermissionsAsync();
        if (cancelled || status !== 'granted') return;

        // RT-01 (audit round 6): PRIVATE broadcast channel, authorized by RLS on
        // realtime.messages so only the ride's customer + assigned driver can join
        // (a public channel let anyone with the ride UUID track the rider's live
        // GPS). setAuth() attaches the user JWT to the realtime socket so the
        // realtime.messages policy (is_ride_party) can authorize the topic.
        const supabase = getSupabaseClient();
        await supabase.realtime.setAuth();
        if (cancelled) return;
        channelRef.current = supabase.channel(`rider-location:${rideId}`, {
          config: { private: true },
        });
        channelRef.current.subscribe(realtimeStatusLogger('rider_location_share'));

        // Watch position with lower accuracy and less frequent updates
        // (rider location is supplementary, not primary tracking)
        const sub = await Location.watchPositionAsync(
          {
            accuracy: Location.Accuracy.Balanced,
            distanceInterval: 50, // 50m minimum movement
            timeInterval: 15000, // every 15 seconds
          },
          (loc) => {
            if (cancelled) return;
            // They may be booking another ride meanwhile, with a pickup the app wrote (TG-355).
            noteUnaskedFix(loc);
            if (!channelRef.current) return;

            // Broadcast rider location to the channel
            channelRef.current.send({
              type: 'broadcast',
              event: 'rider_location',
              payload: {
                user_id: userId,
                latitude: loc.coords.latitude,
                longitude: loc.coords.longitude,
                timestamp: Date.now(),
              },
            });
          },
        );
        // The effect may have been torn down while watchPositionAsync was
        // awaiting — if so, remove the just-created subscription instead of
        // stashing it in the ref (cleanup already ran and would miss it).
        if (cancelled) { sub.remove(); return; }
        subscriptionRef.current = sub;
      } catch {
        // Silent — rider location sharing is best-effort
      }
    }

    startSharing();

    return () => {
      cancelled = true;
      subscriptionRef.current?.remove();
      subscriptionRef.current = null;
      if (channelRef.current) {
        channelRef.current.unsubscribe();
        channelRef.current = null;
      }
    };
  }, [userId, activeRide?.id, activeRide?.status, activeRide?.requester_rides_along, dual, flowStep]);
}
