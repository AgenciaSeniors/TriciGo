# Saved locations

The rider app and web profile read the signed-in rider's profile with
`customerService.ensureProfile`. Both edit the JSON array in
`customer_profiles.saved_locations` (migration `00001_initial_schema.sql`, default
`[]`). These screens have no feature switch. The two page paths and help article
are under `saved-locations` in [the registry](registry.json).

Each item includes a label, address, latitude and longitude. Current forms also save
a kind (`home`, `work` or `other`) and optional driver directions. The rider app
requires a selected address and a nonblank label. Its search shortcuts can open
the editor with `kind=home` or `kind=work`. The web form checks the trimmed label
and address. The coordinates come from the location picker.

Both surfaces write the whole updated array through `customerService.updateProfile`.
The edit and delete handlers identify the row by its array index. They only replace
the visible list after a successful write. Concurrent edits from different clients
can overwrite each other.

To verify on a test account, save a named map point in the app, reopen the web
profile, edit its label there and reload the app. Cancel a deletion and verify the
row remains, then confirm deletion and reload both lists.
