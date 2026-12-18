# TG-15 · Moto Deportiva panel reads

Section 11 covers the overview, pilots, waitlist and period metrics. The
existing risky actions tests cover notice confirmations. This pass exercises
only reads, through the real screen and API with intercepted HTTP.

## Plan

1. Verify the four operating statuses separately from the card visibility
   flag, including the earlier overview shape. Check pilots with different
   connection states, the last notice, and empty lists.
2. Search the synthetic waitlist by partial name and phone. Verify missing
   values and local filtering, and keep the overview count independent.
3. Check the 30-day default, 7 and 90-day requests, selected button, metric
   values and the pilot hours retention note. Deliver responses in both
   orders, including an error, using controlled promises.
4. Exercise a rejected read and missing RPCs. Verify that changing the
   metrics period can recover independently of the other sections.
5. Reproduce any real discrepancy outside the passing suite. Run isolated
   mutations and a clean baseline, the admin suite, types, lint, translation
   checks and review areas.

## Boundaries

The page and service fall under dispatch, the route guards under access,
and the reference migrations under schema. Only tests and evidence change.
The three read RPCs use POST. Verify their paths, methods and period bodies.
Do not toggle the service, alter any roster, send notices or touch rides or
fares. This screen harness does not exercise middleware or a live database.
