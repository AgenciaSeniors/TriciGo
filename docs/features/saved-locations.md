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
label and address and requires a usable point.

Editing the address text behaves differently (TG-135). On the web it drops
the point, and Save comes back after a result or a map point is picked. In
the app, typing changes nothing until a result is picked: Save stays on and
writes the previous address.

## Choosing on the map (web)

The map is above the list and the form is under it. "Elegir en el mapa" scrolls up
to the map and leaves the focus on it, so the arrows and Enter work right away; if
it is still loading, the focus arrives with it. A point ends the map mode once its
address is there, and the page goes back to that address in the form. It stays
where it is when the rider already went on with another field. Until the address
arrives the form has the place before it, so Save waits and says so.

## Keeping a shortcut

The Home and Work shortcuts exist only in the app's ride search
(`resolveFixedPlaces` in `AddressSearchInput`). The first row that holds a
slot wins, and a second Casa is listed with the other places. The web search
lists every saved place together.

In the app, ride search can open the editor for Home or Work. Search
inside the editor omits those shortcuts. Since #1615, `heldFixedSlot`
identifies the shortcut an older place without a kind already occupies.
An explicit choice wins. Otherwise `kindAfterEdit` preserves the current
holder on edit. A duplicate label alone cannot claim another row's slot.

Since #2024 the web editor follows the same rule (TG-242). It opens a place
without a kind with the shortcut it holds (`heldFixedSlot`) and saves with
`kindAfterEdit`, so editing only the directions keeps it. Rows the old web
editor already wrote as `other` stay `other` until the rider picks Home or
Work.

## Saving changes

Both surfaces write the whole array through `customerService.updateProfile`.
The app identifies the row by its array index. Web serializes writes, finds
the row by a stable in-memory key and carries that key across replacements.
Concurrent edits from different clients can still overwrite each other.

To verify on a test account, save a named map point in the app, reopen the web
profile, edit its label there and reload the app. Cancel a deletion and verify the
row remains, then confirm deletion and reload both lists.
