// ============================================================
// TriciGo — Presence Service
// Manages Supabase Presence for ride-search driver tracking
// and Broadcast for fast accept notifications.
// ============================================================

import type { RealtimeChannel } from '@supabase/supabase-js';
import type {
  SearchingDriverPresence,
  DriverAcceptedBroadcast,
} from '@tricigo/types';
import { getSupabaseClient } from '../client';
import { realtimeStatusLogger } from './_realtime-status';

/** Active channels keyed by rideId */
const activeChannels = new Map<string, RealtimeChannel>();

/** The latest presence each driver-side channel should carry once it has joined. */
const presenceOf = new Map<RealtimeChannel, SearchingDriverPresence>();

/**
 * Presence and channel calls are best-effort: they reject when the socket drops or a push times
 * out, and nobody waits on them. Before this, the rejection went unhandled (Sentry
 * TRICIGO-MOBILE-16).
 */
function quiet(result: Promise<unknown>): void {
  result.catch(() => { /* best-effort: presence is supplementary */ });
}

/**
 * realtime-js rejects any presence push on a channel that never joined ("tried to push
 * 'presence' to '…' before joining"), so track and untrack only go out once it has.
 */
function hasJoined(channel: RealtimeChannel): boolean {
  return String(channel.state) === 'joined';
}

export const presenceService = {
  // ── Driver-side ──────────────────────────────────────────

  /**
   * Driver joins the ride-search Presence channel so the
   * requesting passenger can see them on the map.
   */
  joinRideSearch(
    rideId: string,
    presence: SearchingDriverPresence,
  ): RealtimeChannel {
    const supabase = getSupabaseClient();
    const channelName = `ride-search:${rideId}`;

    // Reuse existing channel if still open. The offer card joins again on every GPS fix, often
    // before the channel has joined: then the latest presence waits for SUBSCRIBED.
    const channel = activeChannels.get(rideId);
    if (channel) {
      presenceOf.set(channel, presence);
      if (hasJoined(channel)) quiet(channel.track(presence));
      return channel;
    }

    const logStatus = realtimeStatusLogger('ride_search_join');
    // RT-02 (audit round 8): PRIVATE channel — a public presence/broadcast channel
    // leaked every reviewing driver's name, photo, rating, vehicle (incl. plate) and
    // location to anyone holding the rideId. Authorized by RLS on realtime.messages
    // (can_access_ride_search: the ride's customer + drivers with an active offer).
    const joining = supabase.channel(channelName, { config: { private: true } });
    presenceOf.set(joining, presence);
    // Attach the user JWT to the realtime socket before subscribing so the
    // realtime.messages policy can authorize this private topic.
    quiet(
      supabase.realtime.setAuth().then(() => {
        // The card may have left (or left and joined again with a new channel) while the
        // socket was being authorized: subscribing then would join a removed channel.
        if (activeChannels.get(rideId) !== joining) return;
        joining.subscribe((status, err) => {
          if (status === 'SUBSCRIBED') {
            const latest = presenceOf.get(joining);
            if (latest) quiet(joining.track(latest));
          }
          logStatus(status, err);
        });
      }),
    );

    activeChannels.set(rideId, joining);
    return joining;
  },

  /**
   * Driver leaves the ride-search Presence channel
   * (dismiss, timeout, navigate away).
   */
  leaveRideSearch(rideId: string): void {
    const channel = activeChannels.get(rideId);
    if (!channel) return;

    activeChannels.delete(rideId);
    presenceOf.delete(channel);
    if (hasJoined(channel)) quiet(channel.untrack());
    quiet(getSupabaseClient().removeChannel(channel));
  },

  // ── Client-side ──────────────────────────────────────────

  /**
   * Passenger subscribes to the ride-search channel to see
   * which drivers are reviewing the offer, and receive the
   * fast "driver_accepted" broadcast.
   */
  subscribeToSearchingDrivers(
    rideId: string,
    onSync: (drivers: SearchingDriverPresence[]) => void,
    onAccepted: (data: DriverAcceptedBroadcast) => void,
  ): RealtimeChannel {
    const supabase = getSupabaseClient();
    const channelName = `ride-search:${rideId}`;

    // RT-02 (audit round 8): PRIVATE channel — only the ride's customer and drivers
    // with an active offer may join (RLS on realtime.messages via can_access_ride_search).
    const channel = supabase.channel(channelName, { config: { private: true } });

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<SearchingDriverPresence>();
        const drivers: SearchingDriverPresence[] = [];
        for (const presences of Object.values(state)) {
          for (const p of presences) {
            drivers.push({
              driverId: p.driverId,
              name: p.name,
              avatarUrl: p.avatarUrl,
              vehicleType: p.vehicleType,
              rating: p.rating,
              location: p.location,
              joinedAt: p.joinedAt,
            });
          }
        }
        onSync(drivers);
      })
      .on('broadcast', { event: 'driver_accepted' }, (payload) => {
        onAccepted(payload.payload as DriverAcceptedBroadcast);
      });

    // Attach the user JWT to the realtime socket, then subscribe, unless the passenger left the
    // search while the socket was being authorized. A channel that dropped keeps its last presence
    // state: forget who was looking until it joins again and syncs (TG-107: the searching screen
    // hides "Pide ayuda" while a driver has the offer open, and must not with nobody looking).
    const logStatus = realtimeStatusLogger('ride_search_drivers');
    quiet(
      supabase.realtime.setAuth().then(() => {
        if (activeChannels.get(rideId) !== channel) return;
        channel.subscribe((status, err) => {
          logStatus(status, err);
          if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') onSync([]);
        });
      }),
    );

    activeChannels.set(rideId, channel);
    return channel;
  },

  // ── Driver broadcast ─────────────────────────────────────

  /**
   * Driver broadcasts acceptance as a fast-path notification
   * so the client can play the accept animation immediately
   * (before the DB RPC completes).
   */
  broadcastDriverAccepted(
    rideId: string,
    data: DriverAcceptedBroadcast,
  ): void {
    const channel = activeChannels.get(rideId);
    if (channel) {
      quiet(
        channel.send({
          type: 'broadcast',
          event: 'driver_accepted',
          payload: data,
        }),
      );
      return;
    }

    // If channel doesn't exist yet (edge case), create a temporary one.
    // RT-02: private channel (authorized via realtime.messages / can_access_ride_search).
    const supabase = getSupabaseClient();
    const channelName = `ride-search:${rideId}`;
    const tempChannel = supabase.channel(channelName, { config: { private: true } });

    // Safety: clean up temp channel regardless of subscription outcome
    const cleanupTimeout = setTimeout(() => {
      quiet(supabase.removeChannel(tempChannel));
    }, 5000);

    supabase.realtime
      .setAuth()
      .then(() =>
        tempChannel.subscribe((status) => {
          if (status === 'SUBSCRIBED') {
            quiet(
              tempChannel.send({
                type: 'broadcast',
                event: 'driver_accepted',
                payload: data,
              }),
            );
            // Clean up after a short delay (cancel the safety timeout)
            clearTimeout(cleanupTimeout);
            setTimeout(() => {
              quiet(supabase.removeChannel(tempChannel));
            }, 2000);
          }
        }),
      )
      .catch(() => { /* best-effort */ });
  },

  // ── Cleanup ──────────────────────────────────────────────

  /**
   * Unsubscribe and remove the ride-search channel (client or driver).
   */
  unsubscribeSearch(rideId: string): void {
    const channel = activeChannels.get(rideId);
    if (!channel) return;

    activeChannels.delete(rideId);
    presenceOf.delete(channel);
    quiet(getSupabaseClient().removeChannel(channel));
  },

  /**
   * Clean up all active search channels (e.g. on logout).
   */
  cleanupAll(): void {
    const supabase = getSupabaseClient();
    for (const [rideId, channel] of activeChannels) {
      activeChannels.delete(rideId);
      quiet(supabase.removeChannel(channel));
    }
    presenceOf.clear();
  },
};
