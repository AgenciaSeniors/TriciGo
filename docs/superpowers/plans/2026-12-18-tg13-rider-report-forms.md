# TG-13 item 7 — Rider dispute and lost-item forms

## Scope and plan

The existing client tests cover support links with both features disabled, picker failure and missing fields for lost items. This pass starts at the two enabled forms on the QA branch at `e9791c23` (master `97b084b7`). It does not exercise ratings, the ride completion screen or a live backend.

1. Render each form with synthetic route parameters and a synthetic rider. Serve the feature flags, ride participants and submission responses over the existing simulated Supabase HTTP transport. Use the actual form, schema and service code.
2. Check the selected reason or category, trimmed description, ride and participant identifiers and empty attachment lists. Keep the first submit pending to check the disabled state. Return a temporary failure, verify the original draft remains editable and retry. Check success and navigation on acknowledgment.
3. Exercise the dispute length boundaries in `packages/api/src/schemas.ts` and the active lost-item uniqueness error from migration 00041. Probe localization of validation feedback separately.
4. Demonstrate failures against deliberate regressions in a disposable copy. Run focused tests and the full client suite on the unchanged runtime, then verify types, lint and translations. Document any defect separately for review.

Both routes classify as access and dispatch. Disputes also classify as money. Imported services and upload helpers include access and money paths. The new screen test and plan classify outside sensitive areas. No service, app, native module, feature flag, account or database changes are in scope. No photos, support messages or real notifications are sent. The harness cannot establish database effects, ride state transitions, delivery to another device or native presentation.
