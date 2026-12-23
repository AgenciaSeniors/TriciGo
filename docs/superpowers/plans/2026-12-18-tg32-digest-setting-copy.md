# TG-32 — Team digest setting help

1. Add a failing admin copy test across Spanish, English and Portuguese.
   Check all four recipient roles (00668), the two dispatch opportunities
   in Cuba time and the late activation warning (00656, 00670).
2. Correct only `platform_config.team_digest_enabled_help` in each locale.
   Keep dispatch, subscriptions, permissions and panel behavior unchanged.
3. Verify the regression, related local tests, Spanish wording, locale parity
   and review areas. Use simulated delivery only.

## Recipient page follow-up

The team-only Spanish unsubscribe page also promises 07:00 delivery.
Check the initial and resubscribed views with a synthetic fragment and
a local stub for the function. Verify opening the page does nothing and
each simulated choice makes just one call. Share a single timing message
between those views. Leave all subscription and dispatch behavior intact.
