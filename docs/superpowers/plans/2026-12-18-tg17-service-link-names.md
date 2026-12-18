# TG-17 · Accessible names for related service links

1. Render all four service pages on fe8bd99d, mocking the blog lookup
   locally. Capture the accessible names of the related links in Chromium.
   Check that the image has empty alternative text and that each visible
   name still links to the correct service. Reproduce the failure first.
2. Make only the repeated card icon decorative. Preserve the main image,
   text, URLs, grid layout, metadata and other links.
3. Repeat the tests and browser observations. Check Lighthouse, types,
   lint and translations. Verify that the separate layout changes in
   #1610 compose with this change without modifying that branch.
