# TG-17 · Keep schedule rows readable with large text

1. Reproduce the overflow with the four synthetic vehicle schedules from
   the public fare tests. Existing reflow tests cover the missing-data
   state. Check a populated transport hub and the four service bodies.
2. Add a failing layout regression with populated rows. Allow the price
   label to wrap at spaces, keep times and amounts intact and let the
   grid respond to the reader's font. Preserve native tables, captions,
   column and row associations, all copy and the existing formatter.
3. Compare widths, row content and word boundaries at 16, 24 and 32 px
   root text in Chromium with both themes. Verify the unavailable state,
   run the related tests and document screenshots before opening review.

Only table styling changes. No request, fare computation, currency
conversion, cache, metadata or service change is part of this work.
