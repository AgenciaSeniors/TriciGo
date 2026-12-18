# TG-17 · Reading the four service pages on a narrow screen

The server component ServiceLanding renders /moto, /auto, /triciclo and
/mensajeria. Scope this check to its content. Keep the store buttons,
site chrome, copy, structured data, destinations and guide visibility intact.

1. Render all four pages with local images, the theme bootstrap, the
   shipped font and global styles. Check text rectangles, document width,
   and links against card bounds at 320, 360 and 1366 CSS pixels. Test
   root font sizes of 16, 24 and 32 pixels in both themes.
2. If overflow is confirmed, add failing regression tests for those
   cases. Keep changes local and support text enlargement and natural
   wrapping. Never hide horizontal overflow to pass a width check.
3. Repeat with system preferences and saved overrides. Check keyboard
   navigation, contrast and Lighthouse accessibility. Verify the compiled
   routes with synthetic data and run the web checks. Document any
   failures outside this component separately.
