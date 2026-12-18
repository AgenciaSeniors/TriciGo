# TG-200 · Keep the rider's explicit theme during startup

## Evidence and scope

A synthetic Profile run on e98aee66 delayed the initial dark preference until
after the rider chose light. The singleton reverted to dark even though storage
held light. Both Profile and the home shortcut call setThemeMode. The client
store imports only Appearance, Zustand, AsyncStorage and the shared theme
factory. It runs one read on module initialization. The proposed files match
no sensitive review area. No changes to either screen, the driver store,
NativeWind synchronization, shared packages or device APIs.

## Plan

1. Add unit cases using a fresh store per test with a deferred storage read.
   Exercise explicit light, dark and a return to automatic before resolution.
   Check that the unwanted state is never published and storage is not rewritten.
   Include a failed write, ordinary restoration, invalid values and a read failure.
2. In the client store record an explicit choice before publishing the new
   state. Only install a valid startup value if no choice has been made. The
   flag is local to this singleton because there is only one startup read.
   Keep write failure behavior unchanged. Persistence after a rejected write
   is outside this change.
3. Run the unit tests and existing synchronization, home and Profile tests.
   Replay the reported Profile interleaving in a disposable copy. Check types,
   lint, translations, changed paths and PR requirements. On real devices,
   verify cold start after a selection and following a phone scheme change.
   Synthetic coverage cannot determine native storage timing.
