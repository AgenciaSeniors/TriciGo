# TG-17 · Make the web blog index usable with larger text

A 32-character search with no spaces produced a 366px document in a
360px viewport. At a 32px root size the search field had zero usable
width there. A middle page with both pagination links reached 510px,
and the clipped cards hid parts of ordinary words.

1. Exercise the server-rendered /blog page with synthetic posts and an
   empty search. Add failing tests for the field and submit button, query
   and card wrapping and both pagination links.
2. Keep the GET form, WebKit minimum-width fix, page links, text, metadata,
   data access and article pages intact. Change local layout rules only.
3. Measure overflow in Chromium with local images and styles at 320,
   360, 390, 768 and 1366 CSS pixels. Check both themes, the keyboard,
   contrast and Lighthouse accessibility. Run the web tests for the
   blog, lint, type checks and translation parity. Record the captures
   and leave the full build and smoke checks to CI.

## Search field contrast

Check the empty input separately. Its default Chromium placeholder
color gives 3.70 to 1 on the dark card. Reuse the existing field class
for its theme-aware color, retain a visible keyboard focus indicator
and verify form submission on loopback.
