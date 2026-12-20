# TG-222 · Keep the pagination summary quiet after a read failure

## Goal and plan

Reproduce [the failed filtered list](https://edua56621636.atlassian.net/browse/TG-222)
with synthetic HTTP. A successful count must never make a failed row
read look empty. A genuine empty result must still announce its state.
Previous should recover from a failure beyond page one. Retry must retain
the city and date and restore the summary on success.

Resume the shared table tests and fix from `a7e99b4d` and `cfd74c51`
on current master. Keep current wrapping styles. Check the exact date
and city case across all four simulated roles and verify the live
region after recovery. Do not modify any page, hook, service, permission,
count, locale or query. The later commits for separate footer consumers
are outside this scope.
