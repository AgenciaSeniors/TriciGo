# TG-17 · Loading feedback for web lists

A pending list renders one to four cards of animated background gradients, with no readable status. With reduced motion or forced colors a person may see an empty container. Thirteen pages use the shared list, including a pair of mutually exclusive branches on the corporate profile.

## Scope and acceptance

1. Exercise the existing WebSkeletonList in all three web languages. Confirm the label is missing today. Hold a synthetic history request across failure, retry and recovery.
2. Show one translated, non-interactive status in place of the first placeholder heading. Preserve the number of cards, hide decorative bars from assistive technology, and leave the standalone card and legal document status independent.
3. Use the web theme and existing common loading translation. Check that small widths and 200% text do not clip the label. Compare system and saved light and dark themes on phone and desktop widths, including reduced motion.
4. Keep the change local to WebSkeleton.tsx. The consuming routes, authentication, services, data fetching, navigation, theme initialization and active TG-10 work remain unchanged. Do not tie announcement timing to a timer or keep a stale label after unmount.

Risk: adding a status to every row or to the primitive bar would repeat the message. Revert the shared component and its tests together if needed. Verify actual screen reader speech separately from DOM and browser accessibility tree checks.

## Verification commands for the reviewer

```sh
pnpm --dir apps/web exec vitest run webSkeleton.screen rideHistory.screen legalPagesSsr webEmptyState.screen untranslatedText
pnpm --dir apps/web exec tsc --noEmit --incremental false
node scripts/check-i18n-parity.mjs
```
