// ============================================================
// TriciGo driver — background work has to be defined by the JS entry point
//
// When Android restarts the app with no screen (a data-only push such as the ride offer launch or
// the keepalive nudge, or a location update for the background task), React Native loads the bundle
// but nothing renders. expo-router only requires the route files (app/_layout.tsx included) when it
// renders, so anything defined there does not exist in that case. Measured on the emulator on
// 2026-11-21: after killing the app, the push arrived and the JS loaded, but expo-task-manager
// reported "No task registered for key expo-task-manager", and no heartbeat was sent.
//
// So the entry point loads, before expo-router: the Supabase session storage (without it the
// background code runs as `anon`) and the modules that call TaskManager.defineTask.
// ============================================================

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

const appDir = resolve(__dirname, '../..');
const read = (path: string) => readFileSync(resolve(appDir, path), 'utf8');

function importOrder(source: string): string[] {
  return [...source.matchAll(/^import\s+['"]([^'"]+)['"];?\s*$/gm)].map((m) => m[1] ?? '');
}

describe('driver JS entry point', () => {
  const main: string = JSON.parse(read('package.json')).main;

  it('is the app entry file, not expo-router/entry directly', () => {
    expect(main).toBe('./index.ts');
  });

  it('loads the session storage and every background task before expo-router', () => {
    const order = importOrder(read(main));
    const router = order.indexOf('expo-router/entry');
    expect(router).toBeGreaterThan(-1);
    for (const module of [
      './src/lib/authStorage',
      './src/services/locationBackgroundTask',
      './src/tasks/rideOfferLaunchTask',
    ]) {
      const at = order.indexOf(module);
      expect(at, `${module} must be imported by the entry`).toBeGreaterThan(-1);
      expect(at, `${module} must load before expo-router/entry`).toBeLessThan(router);
    }
    expect(order.indexOf('./src/lib/authStorage')).toBe(0);
  });

  it('configures the session storage in one place', () => {
    expect(read('src/lib/authStorage.ts')).toMatch(/configureStorage\(/);
    expect(read('src/hooks/useAuth.ts')).not.toMatch(/configureStorage\(/);
  });

  it('does not leave the task definitions in the root layout', () => {
    const layout = read('app/_layout.tsx');
    expect(layout).not.toMatch(/import\s+['"]@\/services\/locationBackgroundTask['"]/);
    expect(layout).not.toMatch(/import\s+['"]@\/tasks\/rideOfferLaunchTask['"]/);
  });
});
