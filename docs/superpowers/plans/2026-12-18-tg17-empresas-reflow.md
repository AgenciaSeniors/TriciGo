# TG-17 · Read the public business page with larger text

At a 360px viewport the business heading widens the page to 365px
at a 24px root and 486px at a 32px root. At 320px the feature cards
and last panel also exceed their available space.

1. Cover the heading, feature layout and both registration links
   with failing tests against the server markup.
2. Keep the changes local to /empresas. Bound padding, let long words
   wrap and adjust the heading and column sizes for narrow screens.
   Keep the copy, links, JSON-LD, shared styles and registration flow intact.
3. Check the result in Chromium with both themes at three root sizes.
   Verify focus order, contrast and Lighthouse accessibility. Run the
   relevant tests, type check, lint and translation parity. Save the
   evidence and patch locally. Leave the full build to CI.
