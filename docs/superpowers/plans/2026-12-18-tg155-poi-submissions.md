# TG-155 · Reading place suggestions

1. Exercise the real moderation page against simulated reads. Reproduce an
   unavailable list being shown as empty and a timestamp inconsistent with
   the POI list. Exercise retry, each filter and the unfiltered result.
2. Make loading, error, empty and populated views mutually exclusive. Reuse
   the table skeleton, data empty state and formatAdminDate. Label the status
   selector and let the reviewer clear the filter when it has no results.
3. Keep the same RPCs, role checks, confirmation dialogs and moderation actions.
   Run the panel tests, type checks, locale parity, lint and production build.
   Use synthetic data only. Leave the other TG-155 pages for separate work.

## Related POI list reads

Reproduce a slow, superseded response (both success and failure) arriving after
a filtered response. Keep the latest rows, count and pagination together.
Distinguish a successful empty search from a read failure, with reset and retry
respectively. Check the default active-only filter on reset. Keep action RPCs
and their confirmations intact. Refresh the current query after an action.
