# TG-14 · Profile Help questions and contact link

## Scope

Retest the signed-in Help screen at `/profile/help` after the FAQ search
parity work (TG-18 item 10). A sighted reader sees a rotated chevron,
but the button does not expose whether its answer is open. Check that
large text leaves questions and the support email usable.

Keep the existing session check, question copy, approved cancellation
answer, search matching and email destination. Leave the public support
route, saved locations, header and shared styles untouched. The page
and its screen test do not map to a review area. The imported API client
maps to access and stays unchanged.

## Steps

1. Use the existing synthetic session and real Help component to check
   the initial state, opening one answer, switching to another, closing
   it, and clearing the state when a query changes. Run the same cases
   before and after the correction.
2. In offline Chromium, use the web stylesheet, local font and locale
   dictionaries. Measure each question, its chevron, open answers and
   the support address at normal and enlarged text sizes. Record the
   accessible state and keyboard behavior.
3. Expose the state from the same variable that controls visibility.
   If overflow is confirmed, bound spacing and allow long words to wrap.
   Verify all questions in Spanish, English and Portuguese and run
   focused tests, types, lint and translation checks. Browser fixtures
   do not replace an assistive technology or real device pass.
