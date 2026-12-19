# TG-17 · Keep the cookie notice readable on short screens

1. Render the cookie notice and its storage failure state locally.
   With the shipped font, stylesheet and theme, check the bounds of
   the heading and actions on 360 px and landscape screens. Confirm
   whether scrolling the page can recover any hidden content.
2. Add a failing regression case before adjusting only the notice
   styles. Keep the text, policy link, consent events, storage and
   analytics behavior unchanged.
3. Repeat with all three locales, larger root text and saved and system
   themes. Check both answers, a failed save, navigation by keyboard
   and the existing analytics tests using mocks. Capture comparisons
   and run the local checks before review.
