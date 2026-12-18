# TG-11 · Shared phone input

Render Input in the existing driver screen harness. Exercise a local
number, a pasted international number, whitespace before the plus sign,
deletion, a selectable country code and optional validation copy. Verify
the accessible field name and the actual press handler. In isolated tests
remove the country-code rule or action and verify the symptoms. Check the
original component, types and lint. Do not change theme or caller screens.

## TG-272 plan

The real Input forwards the original hint even when an error replaces
the visible help. Prefer the active error for the default native hint,
fall back to the original hint on recovery and keep the caller's explicit
accessibilityHint authoritative. Exercise all three states by recording
TextInput props in the screen harness. Run the vehicle and phone suites.
Leave VoiceOver and TalkBack checks to the physical device round.
