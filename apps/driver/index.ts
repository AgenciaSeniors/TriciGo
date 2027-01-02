// TriciGo driver: JS entry point (package.json "main").
//
// Android can start this app with no screen: a data-only push (the ride offer launch, the keepalive
// nudge) or a location update for the background task restarts the killed process and loads this
// bundle without rendering anything. expo-router only requires the route files, app/_layout.tsx
// included, when it renders, so whatever background work needs must be loaded here, before it:
//   1. the Supabase session storage: without it the client starts with no session (`anon`);
//   2. the modules that call TaskManager.defineTask: an undefined task is dropped in silence.
// Imports evaluate in order. Measured on the emulator on 2026-11-21: with the tasks defined in
// app/_layout.tsx, a killed app received the push and loaded the JS, but no task ran.
import './src/lib/authStorage';
import './src/services/locationBackgroundTask';
import './src/tasks/rideOfferLaunchTask';
import 'expo-router/entry';
