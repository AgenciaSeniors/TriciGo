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
