# TG-458 · Saved places: one change at a time, decided by the server

Status: design only, for review. No migration, SQL file, service or permission is part of TG-458.
The facts about the database come from the migrations in git, not from production.

## What is already fixed, and what is not

`customer_profiles.saved_locations` is one JSONB list with no ids. The app and the web send it whole
on every save and delete, so a write undoes whatever its list does not know about.

TG-458 fixes this inside one screen of the rider app: `createSavedPlaceList`
(`apps/client/src/lib/savedPlaceList.ts`, commit `72c18b74`, not on `master` yet when this was
written) sends one write at a time, each built on the list the one before left. The web page has had
the same since TG-135. These cases are still open:

1. **Two devices, or the app and the web.** The second one to write sends a list from before the
   first one's change.
2. **Leaving the screen and coming back.** The queue lives as long as the screen. Probe on another
   version of the TG-458 fix, which was not kept: with Casa and Gimnasio saved, delete Gimnasio
   (answer pending), leave, come back, delete Casa. The server got `[Casa]` and then `[Gimnasio]`, so
   Gimnasio came back. The fix that was kept and the web page also make their queue when the screen
   opens, so by reading the code they have the same limit. It was not run on either.

## Proposal

One function that applies one change to the list the server holds at that moment:

    change_my_saved_place(p_action text, p_place jsonb, p_old jsonb) returns jsonb

| Argument | `add` | `replace` | `delete` |
| --- | --- | --- | --- |
| `p_place` | the new place | the new place | null |
| `p_old` | null | the place as the person saw it | the place as the person saw it |

It returns `{ "status": "ok" | "not_found" | "invalid", "saved_locations": [...] }`, always with the
list as it is after the call, so the screen can draw it without another read.

What it does, in one transaction:

1. Locks the caller's row (`SELECT ... FOR UPDATE`). A second change waits and starts from the list
   the first one left. This is the queue, for every device.
2. Finds `p_old` by content: label, address, latitude, longitude, kind and details, with a missing
   kind or details equal to null. Same rule as `samePlace` in `savedPlaceList.ts`. Of two places that
   are the same it takes one.
3. Applies the change, or answers `not_found` and writes nothing.
4. `add` of a place that is already there, identical, writes nothing and answers `ok`: a retry after a
   lost answer does not store it twice.
5. Checks the shape of `p_place` with the limits of `updateProfileSchema`
   (`packages/api/src/schemas.ts`): label 1 to 100, address 1 to 500, details up to 200, kind one of
   the three, and at most 20 places. Nothing enforces the 20 today, so check how many people are over
   it before turning it on.

Places keep no id: old versions would drop it on their next write, and content is enough once the
server decides.

## Who may call it

- Only a signed-in person, on their own row: `auth.uid()`, with no user id argument. Without a session
  it raises `not_authenticated`.
- `SECURITY INVOKER` is enough. `cp_select` and `cp_update` (00001) already let a person read and
  update their own row, and the rating trigger (00434, 00607) keeps protecting `rating_avg`.
- `REVOKE ALL ... FROM PUBLIC, anon` and `GRANT EXECUTE ... TO authenticated, service_role` in the
  same migration, with `search_path` set.
- Someone without a `customer_profiles` row: the clients call `ensureProfile` first, as today.

## Old app versions

They keep sending the whole list with a direct `UPDATE`, and that must keep working: it is how they
save. So they can still undo a change made elsewhere, and the function does not prevent it. A trigger
cannot tell a stale list from a real deletion.

- **New clients** call the function. If it does not exist (`PGRST202`) they use the TG-458 queue, so
  the app can ship before or after the migration.
- **Both kinds together** are no worse than today.
- **Closing the direct write** is a later step: when `app_opens` (00622) shows few old versions, a
  trigger can refuse client updates of `saved_locations`. The web does not report to `app_opens`, but
  it is always the deployed version.

The client queue stays with the function: it keeps the person's order on a slow connection and tells
the screen what is pending.

## To decide before writing it

1. **The place was changed, not deleted, on the other device.** `not_found` covers both, and the text
   shown today says it was deleted. Options: a new text ("Esta ubicación cambió. Revísala antes de
   guardar."), or a separate status for it.
2. **Case 2 without waiting for the server:** keep the queue outside the screen, one per account, in
   both clients. Smaller than the function, and it does not help with two devices.

## Tests the change will need

- Two sessions, each with one change on the same row: both survive, in either order.
- Delete and replace of a place that is gone: `not_found`, list unchanged.
- The same `add` twice stores one place.
- Another person's row and a call without a session: refused.
- An old client's whole-list `UPDATE` still works.
- Client: without the function, the queue behaves as it does today.
