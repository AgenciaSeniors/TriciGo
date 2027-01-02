'use client';

import { useEffect, useState } from 'react';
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
  const sends = await fleetService.readInviteSends(fleet.fleet.id).catch((err: unknown) => {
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
  const failed = memberships.failed || owned.failed;
  // A read that failed and runs again is not a first load: its error stays, with the button that was pressed.
  const waiting = (!memberships.data && !memberships.failed) || (!owned.data && !owned.failed);
  const view = deriveCorporateView({
    memberships: memberships.data,
    ownedFleet: owned.data?.fleet,
    load: failed && !waiting ? null : 0,
  });

  // The server took the request of this company. Until a read brings its fleet, no answer, an empty one
  // included, says that there is none: the page only offers to read again.
  const [sent, setSent] = useState<{ companyId: string; readBack: boolean } | null>(null);
  const arrived = sent !== null && owned.data?.fleet?.account.id === sent.companyId;
  useEffect(() => { if (arrived) setSent(null); }, [arrived]);

  return {
    view,
    /** A request that was sent and is not in what was read: 'reading' it back the first time, and then 'unread'. */
    sent: sent === null || arrived ? null : sent.readBack ? 'unread' as const : 'reading' as const,
    sends: owned.data?.sends ?? null,
    /** What shows is the last thing known: a later read failed. */
    stale: memberships.stale || owned.stale,
    busy: memberships.busy || owned.busy,
    retry: () => {
      if (!memberships.data) void memberships.reload();
      void owned.reload();
    },
    requested: (companyId: string) => {
      setSent({ companyId, readBack: false });
      void owned.reload().then(() => setSent((now) => now && { ...now, readBack: true }));
    },
    reloadFleet: owned.reload,
    // What was just saved shows at once, and it is read again: an answer on its way is dropped, and it could
    // be the one that brings what another action saved.
    changeDrivers: (next: (now: FleetMember[]) => FleetMember[]) => {
      owned.change((now) => (now.fleet ? { ...now, fleet: { ...now.fleet, members: next(now.fleet.members) } } : now));
      void owned.reload();
    },
    reloadMemberships: memberships.reload,
    /** The person left that fleet. */
    left: (memberId: string) => {
      memberships.change((now) => now.filter((m) => m.member_id !== memberId));
      void memberships.reload();
    },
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
