# TG-15 · Review reads in the admin panel

## Scope

Section 8, following the role and moderation action checks in #1556.
Exercise the existing /reviews page without changing visibility, feature
status or permissions. Use a real Supabase client over synthetic HTTP
and no signed-in sessions. Keep all requests read-only.

1. Check a full last page and a page with a successor. Change the star
   filter on a later page. Check the comment shown as well as the query.
2. Combine Havana calendar boundaries and rating. Clear dates and keep
   the rating. Delay the embedded tag request and change the filter.
3. Fail a filtered read, then retry. Separately compare the summary and
   list when a statistics request fails or hits the configured row cap.
4. Prove regression sensitivity in a disposable copy. Run the related
   screens, the admin suite, lint, types and the PR checks. Report any
   confirmed product gaps with a reproduction outside the passing suite.
