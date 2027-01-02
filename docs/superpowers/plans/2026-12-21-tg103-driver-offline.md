# TG-103 · Driver connection notice

Only change the driver's OfflineBanner presentation and its screen test.
The banner lives above every route, including screens with opposite
status bar icon styles. Keep the safe area separate from the dark notice,
and avoid changing the active screen's system UI. Match the Midnight Ember
driver palette and use a single orange progress fill. Preserve all existing
copy, reconnection timer, network observations, queue and retry logic.
Leave the wallet, trip view, floating header and passenger app untouched.

Render the empty offline and connected states and a two-action sync.
Measure text and progress using the compiled driver classes and inline
colors. Exercise elapsed time, retries, expansion and reconnect. Check the
existing language suite, types and lint. On a phone verify the clock and
expandable rows in both themes and on a forced-dark route. The screen
tests cannot establish native status bar rendering or real queue activity.
