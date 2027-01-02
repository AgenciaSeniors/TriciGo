// The id of an account's request for a fleet (TG-18). The server gives the same
// company back for the same id (00793), so a request whose answer was lost is
// not a second company: not with a corrected name, not an hour later, not after
// a reload, not from another tab. It names a request, so it is not secret and
// it is never thrown away: one that TriciGo already rejected gets a new id when
// the next one is sent. Nothing of what was typed is kept.

import { newRequestId } from '@tricigo/utils';

/** The server takes only a uuid, and anything can be in a browser. */
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The ids a browser did not keep (blocked, full): they last as long as the site is open. */
const here = new Map<string, string>();

export function fleetRequestId(userId: string) {
  const at = `tricigo:fleet-request:${userId}`;
  const kept = () => {
    const unkept = here.get(at);
    if (unkept) return unkept;
    try { return window.localStorage.getItem(at); } catch { return null; }
  };
  const keep = (id: string) => {
    here.delete(at);
    try { window.localStorage.setItem(at, id); } catch { here.set(at, id); }
    return id;
  };
  return {
    current: () => {
      const id = kept();
      return id && UUID.test(id) ? id : keep(newRequestId());
    },
    /** The request of the id of now was already decided: the next one is another. */
    renew: () => keep(newRequestId()),
  };
}
