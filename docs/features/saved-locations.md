# Saved locations

The rider app and web profile read the signed-in rider's profile with
`customerService.ensureProfile`. Both edit the JSON array in
`customer_profiles.saved_locations` (migration `00001_initial_schema.sql`, default
`[]`). These screens have no feature switch. The two page paths and help article
are under `saved-locations` in [the registry](registry.json).

## Editing an address

Places have a label, address and coordinates. They can also have a kind
(`home`, `work` or `other`) and directions for the driver. The rider app
requires a selected address and a nonblank label. Web checks the trimmed
label and address and requires a usable point. Editing the address text
invalidates the previous selection. Picking a result again enables Save
when the other fields are valid (TG-135).

## Keeping a shortcut

In the app, ride search can open the editor for Home or Work. Search
inside the editor omits those shortcuts. Since #1615, `heldFixedSlot`
identifies the shortcut an older place without a kind already occupies.
An explicit choice wins. Otherwise `kindAfterEdit` preserves the current
holder on edit. A duplicate label alone cannot claim another row's slot.

The web editor still initializes a missing kind to `other` (TG-242).
Editing even just the directions can remove the shortcut. For a synthetic
place named Casa or Trabajo without a kind, compare saving a note directly
with choosing Home or Work first. The first request writes `other`. The
second writes the selected kind, preserving the shortcut for that place
when it is the first match.

## Saving changes

Both surfaces write the whole array through `customerService.updateProfile`.
The app identifies the row by its array index. Web serializes writes, finds
the row by a stable in-memory key and carries that key across replacements.
Concurrent edits from different clients can still overwrite each other.

To verify on a test account, save a named map point in the app, reopen the web
profile, edit its label there and reload the app. Cancel a deletion and verify the
row remains, then confirm deletion and reload both lists.
