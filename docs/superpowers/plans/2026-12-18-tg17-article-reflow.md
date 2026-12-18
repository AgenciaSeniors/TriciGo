# TG-17 · Read blog articles on a narrow screen

On a 360px viewport with a 32px root, the title “Transporte al aeropuerto”
widens the page to 430px. At a 16px root a long address in a paragraph
already reaches 475px. The related cards have a fixed minimum width
while their text and padding grow. At 320px with a 32px root, the
share button needs 232px in a panel with 126px of inner space.

1. Add failing tests for reading text, the space around actions and the
   related links. Exercise both plain text and sanitized HTML.
2. Limit changes to article layout. Let long words wrap and give the
   controls room. Keep the index, data reads, sanitizer, metadata,
   structured data, destinations and share behavior unchanged.
3. Run the blog tests, type check, lint and translation parity. Compare
   server output and measure text, controls and cards in local Chromium
   with both themes. Include a short post without recommendations and a
   simulated share error. Check keyboard order, contrast and Lighthouse
   accessibility. The full Next build and smoke checks run in CI.
