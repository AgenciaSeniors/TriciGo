'use client';

import { useRef, useState } from 'react';
import { fleetService, getSupabaseClient } from '@tricigo/api';
import type { FleetInviteSend, FleetMember, FleetWithMembers } from '@tricigo/types';
import { deriveCorporateView } from '@tricigo/utils/fleet/corporateScreen';
import { accountPhone } from '@/lib/accountPhone';
import { useRead } from '@/lib/useRead';

interface Owned {
  /** null: the account owns no fleet. */
  fleet: FleetWithMembers | null;
  /** The invitations sent for it. null is unknown (the read failed), never "nothing was sent". */
  sends: FleetInviteSend[] | null;
}

async function readOwned(userId: string): Promise<Owned> {
  const fleet = await fleetService.getFleetByOwner(userId);
  if (!fleet) return { fleet, sends: null };
  const sends = await fleetService.getInviteSends(fleet.fleet.id).catch((err: unknown) => {
    console.error('Fleet invitations not read:', err);
    return null;
  });
  return { fleet, sends };
}

/**
 * The fleets of an account: the ones it drives for and the one it owns, as the
 * app shows them (packages/ui/src/fleet/useFleetScreen.ts). What to draw is
 * decided by the same rules, in @tricigo/utils/fleet/corporateScreen: the
 * request form needs both reads, because a form sent over a fleet that could
 * not be read would be a second one.
 */
export function useFleet(userId: string | null) {
  const memberships = useRead(userId, () => fleetService.getMyMemberships(), { refresh: true });
  const owned = useRead(userId, readOwned, { refresh: true });
  // What was known when a request was sent: "no fleet" is not true any more.
  const [before, setBefore] = useState<Owned | null>(null);
  const outdated = owned.data !== undefined && owned.data === before;
  // Sending a request takes a while, and the tab can come back and read again meanwhile.
  const latest = useRef(owned.data);
  latest.current = owned.data;

  const failed = memberships.failed || owned.failed || (outdated && owned.stale);
  // A read that failed and runs again is not a first load: its error stays, with the button that was pressed.
  const waiting = (!memberships.data && !memberships.failed) || (!owned.data && !owned.failed) || (outdated && !owned.stale);
  const view = deriveCorporateView({
    memberships: memberships.data,
    ownedFleet: outdated ? undefined : owned.data?.fleet,
    load: failed && !waiting ? null : 0,
  });

  return {
    view,
    sends: owned.data?.sends ?? null,
    /** What shows is the last thing known: a later read failed. */
    stale: memberships.stale || owned.stale,
    busy: memberships.busy || owned.busy,
    retry: () => {
      if (!memberships.data) void memberships.reload();
      void owned.reload();
    },
    /** A request was just sent: the fleet is read back, and until then nothing says that there is none. */
    requested: () => {
      setBefore(latest.current ?? null);
      void owned.reload();
    },
    reloadFleet: owned.reload,
    changeDrivers: (next: (now: FleetMember[]) => FleetMember[]) => {
      owned.change((now) => (now.fleet ? { ...now, fleet: { ...now.fleet, members: next(now.fleet.members) } } : now));
    },
    /** The person left that fleet. */
    left: (memberId: string) => memberships.change((now) => now.filter((m) => m.member_id !== memberId)),
  };
}

/** The phone of the account. '' when it has none or it could not be read: the request then asks for it. */
export async function readOwnerPhone(userId: string): Promise<string> {
  const supabase = getSupabaseClient();
  const [{ data }, { data: { session } }] = await Promise.all([
    supabase.from('users').select('phone').eq('id', userId).maybeSingle(),
    supabase.auth.getSession(),
  ]);
  return accountPhone((data as { phone: string | null } | null)?.phone, session?.user.phone) ?? '';
}
