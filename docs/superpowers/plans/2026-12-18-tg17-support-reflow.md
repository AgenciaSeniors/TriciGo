# TG-17 · Keep public support questions readable with larger text

At 320 CSS pixels with a 32px root and all questions open, the Spanish
and Portuguese versions of /support reach 358px. At 360px the toggle
and long words in the last Spanish question cross the card border
even though the document fits. The contact cards fit in all three
languages.

1. Cover each native disclosure in the server HTML with a failing test
   for text wrapping and bounded padding. Preserve the approved copy.
2. Let long words wrap and cap the horizontal padding in the support
   disclosures only. Leave the shared FAQ rules, account tickets,
   contact methods and data flow intact.
3. Check the rendered markup in Chromium with local styles, the shipped
   font and the theme script. Compare open disclosures, keyboard
   interaction and contrast for all three languages. Capture both
   themes with saved and system preferences. Run focused web tests,
   lint, type checks and Lighthouse. Leave the Next build to CI.

## Adjustment after the first pass

The initial fix kept the toggle inside the card but split two words in
the last Spanish disclosure at 360px. At 320px the title occupied
269–275px in a 256px content area across the three languages. Use a
5vw upper bound for both the page and card side padding to leave more
space for enlarged text. Recheck the title and all contact links.
