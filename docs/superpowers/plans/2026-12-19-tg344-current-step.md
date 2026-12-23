# TG-344 | Current step of a read-only status indicator

The four driver registration stages and the rider search panel use
StatusStepper. The current position is visible as a colored circle with a
border. None of the labels exposes which step is active.

1. Render the real shared indicator in isolation with localized labels.
   Move the current key forward and back and supply an unknown key.
   Verify a single active label and that other labels remain available.
2. Expose the active label through native selection state and the web
   current-step attribute. Keep the indicator noninteractive and preserve
   visual styles. Do not change the routes, services or progress logic.
3. Run the component and neighboring suites, locale checks, types and lint.
   Confirm the spoken output and focus order with VoiceOver and TalkBack
   on a device before release.
