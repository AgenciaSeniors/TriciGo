// ============================================================
// Camera/picker recovery after Android background-activity death
//
// THE BUG THIS FIXES ("se bloquea y regresa atrás"): on low-RAM Android,
// opening the camera (or Google Photos) backgrounds the app, and the OS
// routinely KILLS our process to give the camera memory. When the user
// confirms the photo, Android relaunches the app from scratch: the JS state
// is gone, the picker's await never resolves, and the user lands back on the
// start screen with their photo lost — perceived as a crash. This is process
// death, not a JS error, so no try/catch or Sentry handler ever sees it.
//
// THE FIX: expo-image-picker persists the interrupted picker result natively;
// `ImagePicker.getPendingResultAsync()` returns it exactly once on relaunch.
// What it can NOT tell us is WHICH flow asked for the photo (selfie? vehicle
// slot 2? avatar?), so before every launch we persist a tiny flow marker in
// AsyncStorage. On relaunch the first consumer triggers a one-shot capture of
// the pending result, and each flow screen asks for "its" asset on mount.
//
// Usage per call site:
//   const result = await launchPickerWithRecovery('my-flow', { anyMeta: 'value' }, () =>
//     ImagePicker.launchCameraAsync(...),
//   );                                        // marks before, clears after (also on a throw)
//   ...
//   // on the screen/hook that owns the flow, at mount:
//   const rec = await consumeRecoveredPickerAsset('my-flow');
//   if (rec) continueFlowWith(rec.asset, rec.meta);
//
// Mirror of apps/client/src/lib/cameraRecovery.ts (per-app on purpose: it
// depends on expo-image-picker / AsyncStorage which are RN-only; keep in sync).
// ============================================================

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { Sentry } from './sentry';

const MARKER_KEY = '@tricigo/pending-picker-flow';

// A pending result only exists right after a relaunch from a killed picker
// session, but the user may reopen the app later or wander before returning to
// the flow screen. Past this window we assume the photo is no longer wanted.
const MARKER_TTL_MS = 15 * 60 * 1000;

export interface RecoveredPickerAsset {
  asset: ImagePicker.ImagePickerAsset;
  meta: Record<string, string>;
}

interface FlowMarker {
  flow: string;
  meta?: Record<string, string>;
  ts: number;
}

// One-shot: getPendingResultAsync() consumes the native pending result, so it
// must run exactly once per process. The first consumeRecoveredPickerAsset()
// call triggers it; everyone awaits the same promise.
let capturePromise: Promise<void> | null = null;
let recovered: { marker: FlowMarker; asset: ImagePicker.ImagePickerAsset } | null = null;

/** Persist which flow is about to open the picker. Call right BEFORE launch. */
export async function markPickerLaunch(
  flow: string,
  meta?: Record<string, string>,
): Promise<void> {
  if (Platform.OS !== 'android') return; // pending-result API is Android-only
  try {
    const marker: FlowMarker = { flow, meta, ts: Date.now() };
    await AsyncStorage.setItem(MARKER_KEY, JSON.stringify(marker));
  } catch {
    /* best-effort — worst case is no recovery, same as before this module */
  }
}

/** Clear the marker after the picker returned (success, cancel or error). */
export async function clearPickerMarker(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    await AsyncStorage.removeItem(MARKER_KEY);
  } catch {
    /* best-effort */
  }
}

/**
 * Open the picker with the recovery marker around it: marked right before the launch,
 * cleared when the picker returns or throws.
 *
 * The marker used to be cleared only after a normal return. A picker that threw (on iPhone,
 * "Failed to read picked image" for a photo kept in iCloud; Sentry TRICIGO-MOBILE-14) left it
 * set, and the next launch within MARKER_TTL_MS reported a process death that never happened.
 * The error still reaches the caller, which says what went wrong.
 */
export async function launchPickerWithRecovery<T>(
  flow: string,
  meta: Record<string, string> | undefined,
  launch: () => Promise<T>,
): Promise<T> {
  await markPickerLaunch(flow, meta);
  try {
    return await launch();
  } finally {
    await clearPickerMarker();
  }
}

/** What getPendingResultAsync() handed back, for the telemetry below. */
function pendingKind(
  pending: Awaited<ReturnType<typeof ImagePicker.getPendingResultAsync>>,
): 'none' | 'error' | 'canceled' | 'empty' | 'asset' {
  if (!pending) return 'none';
  if ('code' in pending) return 'error';
  if (pending.canceled) return 'canceled';
  return pending.assets?.[0] ? 'asset' : 'empty';
}

async function capture(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(MARKER_KEY);
    if (!raw) return; // no interrupted launch
    // Consume the marker unconditionally: whatever happens next, this pending
    // result belongs to that one launch and must not resurrect twice.
    await AsyncStorage.removeItem(MARKER_KEY);
    const marker = JSON.parse(raw) as FlowMarker;
    if (!marker?.flow || typeof marker.ts !== 'number') return;
    if (Date.now() - marker.ts > MARKER_TTL_MS) return;

    // null → nothing pending; { code, message } → picker itself errored. It can also reject:
    // Android reads the photo again to answer, and that read can fail. The error names the file,
    // so only its kind reaches the telemetry.
    let pending: Awaited<ReturnType<typeof ImagePicker.getPendingResultAsync>> = null;
    let kind: ReturnType<typeof pendingKind> = 'error';
    try {
      pending = await ImagePicker.getPendingResultAsync();
      kind = pendingKind(pending);
    } catch {
      /* kind stays 'error' */
    }
    const asset =
      kind === 'asset' && pending && !('code' in pending) ? (pending.assets?.[0] ?? null) : null;

    // TELEMETRY — this is the field instrument for the "se bloquea y regresa
    // atrás" reports: a surviving marker on relaunch means Android KILLED our
    // process while the picker was foregrounded (the normal path clears it).
    // Counting these in Sentry, tagged by flow + whether a photo was actually
    // recovered, turns the process-death hypothesis into measurable data
    // (filter by message; device model arrives in the event context).
    Sentry.captureMessage('picker-process-death: app killed during photo capture', {
      level: 'info',
      tags: {
        recovery_flow: marker.flow,
        recovery_recovered: asset ? 'yes' : 'no',
        // Why nothing was recovered: 'none' means expo-image-picker had no pending result
        // (it only keeps one when the picker answered after Android recreated the activity),
        // 'canceled' that the person backed out of the picker. Every event up to 2026-12-04
        // (TRICIGO-MOBILE-1B, 5 drivers in the onboarding documents) said 'no' without this.
        recovery_pending: kind,
      },
      extra: {
        marker_age_s: Math.round((Date.now() - marker.ts) / 1000),
        meta: marker.meta ?? null,
      },
    });

    if (!asset) return;
    recovered = { marker, asset };
  } catch {
    /* best-effort */
  }
}

/**
 * Ask for the asset recovered for `flow`, if any. Returns it exactly once
 * (subsequent calls — and calls from other flows — get null). Safe to call
 * from any screen mount; the underlying native query runs only once.
 *
 * `matches` narrows it to one instance of the flow (the vehicle a photo was taken for, 00745): a
 * recovered asset whose meta does not match is kept for the screen it belongs to.
 */
export async function consumeRecoveredPickerAsset(
  flow: string,
  matches?: (meta: Record<string, string>) => boolean,
): Promise<RecoveredPickerAsset | null> {
  if (Platform.OS !== 'android') return null;
  if (!capturePromise) capturePromise = capture();
  await capturePromise;
  if (recovered && recovered.marker.flow === flow && (!matches || matches(recovered.marker.meta ?? {}))) {
    const r = recovered;
    recovered = null;
    return { asset: r.asset, meta: r.marker.meta ?? {} };
  }
  return null;
}

/**
 * Give back an asset that consumeRecoveredPickerAsset returned to a screen that went away before
 * it could use it, so the next screen of the same flow (and match) gets it. Does nothing if another
 * asset is waiting.
 */
export function restoreRecoveredPickerAsset(flow: string, rec: RecoveredPickerAsset): void {
  if (recovered) return;
  recovered = { marker: { flow, meta: rec.meta, ts: Date.now() }, asset: rec.asset };
}
