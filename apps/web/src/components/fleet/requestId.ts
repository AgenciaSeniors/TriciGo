// The id of an account's request for a fleet (TG-18). The server gives the same
// company back for the same id (00793), so a request whose answer was lost is
// not a second company: not with a corrected name, not an hour later, not after
// a reload, not from another tab. It names a request, so it is not secret and
// it is never thrown away: one that TriciGo already rejected gets a new id when
// the next one is sent. Nothing of what was typed is kept.

import { isCorporateRequestId, newCorporateRequestId, type FleetRequestId } from '@tricigo/api';

/** For a browser that keeps nothing: it lasts as long as the site is open. */
const here = new Map<string, string>();

export function fleetRequestId(userId: string): FleetRequestId {
  const at = `tricigo:fleet-request:${userId}`;
  const kept = () => {
    try {
      return window.localStorage.getItem(at) ?? here.get(at);
    } catch {
      return here.get(at);
    }
  };
  const keep = (id: string) => {
    here.set(at, id);
    try { window.localStorage.setItem(at, id); } catch { /* `here` has it */ }
    return id;
  };
  return {
    current: () => {
      const id = kept();
      return isCorporateRequestId(id) ? id : keep(newCorporateRequestId());
    },
    renew: () => keep(newCorporateRequestId()),
  };
}
