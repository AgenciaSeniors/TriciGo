# Blocking another user

`blockService` calls `block_user`, `get_blocked_users` and `unblock_user` (00436).
A block belongs to the caller and targets the other person's user ID. Repeating
a block is idempotent. Dispatch checks for either direction of the pair (00437).
Removing one's own block does not remove a block placed by the other person.
There is no screen-level feature flag.

The rider app offers blocking on completed rides with a driver user ID. The web
also offers it on disputed or canceled rides that identify a driver. The driver
trip detail requires a customer ID. The two mobile apps link to the management
list from settings. The web links directly from the profile.

On a test account, cancel the block prompt and check the list. Confirm the block
and verify it appears once. Confirm unblocking and reload the list. Exercise a
fetch error as well. The service treats a missing RPC (`PGRST202`) as an empty
list for compatibility. Other load failures should offer a retry.
