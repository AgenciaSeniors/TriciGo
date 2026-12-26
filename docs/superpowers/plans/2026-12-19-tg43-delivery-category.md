# TG-43 · Delivery category selection, R9-07

Use the screen harness with fake HTTP to open the rider booking
form. Check the accessible names of all five categories. Switch from the
first to the last, choose an intermediate one and return to the first.
Exactly one must expose selection after each press. Do not submit a ride.

In a disposable copy omit the selected state as in the original failure,
then check a stale selection. Run the same test against the untouched
screen and the adjacent booking cases. Keep Android TalkBack validation
open. React Native Web does not forward the native selected state to the DOM.
Capture Pressable props in a separate test file. The DOM cannot verify
what a phone announces.
