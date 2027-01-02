# TG-374 Driver chat quick replies with the keyboard open

## Plan

1. On 0fd088a5, reproduce the difference between a quick reply with the soft keyboard attached and closed using the React Native 0.83.4 responder. Check the horizontal list around the actual reply in the driver chat screen.
2. Extend the existing local chat fixtures in Spanish, English and Portuguese. Focus the text field and type a draft. Check the list's tap policy and simulate a single tap. Verify the one Spanish reply in the fake backend and ensure the draft survives. Keep the original no-draft checks.
3. Change only the quick reply list to let handled presses through. Repeat the responder controls, chat tests, locale and client-side checks. Verify the native keyboard separately on Android and iOS when devices are available.

## Boundaries

The presentation component has no service imports. The driver route imports ride and block services and remains unchanged. The test uses synthetic chat responses. No changes to the message handler, translations, shared components, bubble rendering or the screens under TG-326.

## Results

The closest scroll view around the quick reply omitted keyboardShouldPersistTaps. All three new screen checks found the default never policy while the existing three quick replies passed. With handled, the typed draft remains in the field and the fake backend receives one Spanish reply in all three locales.

The DOM click cannot run native capture. As an independent check, extract the _handleStartShouldSetResponderCapture class field from the installed React Native 0.83.4 Libraries/Components/ScrollView/ScrollView.js and strip its Flow annotations. Run it with the observed list props and an object target. Stub the animation, keyboard attachment, dismissibility and text input checks. For a stationary list with an attached dismissible keyboard and a non-input target, capture changes from true to false. With the keyboard closed or a text input target, capture remains false. During deceleration both policies capture the touch. For empty space, also call the responder's start handler if capture returns false, and the release handler only when the list wins the gesture. Both the default and handled policies blur the focused field. The always control leaves the keyboard open.

### Native follow-up

On Android and iOS, enter an unsent draft in a test chat and tap the arrival reply once with the soft keyboard open. Confirm the draft remains, and exactly one Spanish reply is received. Repeat with the keyboard closed. Check dismissal by tapping unused space and stop a moving reply list without sending anything. No device result is claimed.
