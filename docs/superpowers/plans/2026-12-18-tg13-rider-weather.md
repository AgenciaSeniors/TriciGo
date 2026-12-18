# TG-13 — Weather display during a location change

## Plan

Start at `fa0d993e`. Home can replace a cached position with a GPS fix. It renders the weather chip and its accessible label whenever [useWeather](../../../apps/client/src/hooks/useWeather.ts) supplies data. This is an informational reading independent of fare calculation.

1. Drive the hook with synthetic positions and in-memory responses. Start with a recent cached observation, switch to a distant point and delay or fail the next reading. Test loss of position, late responses and return after the existing thirty-minute cache limit.
2. Check missing and invalid temperatures alongside a real zero and valid decimals. Verify both the returned data and the stored entry.
3. Record reproduced defects, keep corrections local to this hook and retest. Check the rider integration, types, lint, locale parity and local PR gate.

No live networking, maps, account operations, permission changes, pricing, city availability, search or Home edits. The weather hook, city normalization utility, focus helper and tests classify outside the sensitive areas.
