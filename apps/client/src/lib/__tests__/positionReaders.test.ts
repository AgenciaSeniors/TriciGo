import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// TG-355: "Solicitar" asks whether the rider is still at the pickup with the latest position the app
// read. A button that read one and did not tell (it was "Centrar en mi ubicación") left the request
// going on from the place the rider had already left. So positions are read in latestPosition.ts.

const ROOT = join(__dirname, '../../..');
const READS = /\b(getCurrentPositionAsync|getLastKnownPositionAsync|watchPositionAsync)\s*\(/;

/** Where a position is read, and why not through latestPosition.ts. */
const READERS: Record<string, string> = {
  'src/lib/latestPosition.ts': 'the place',
  'src/hooks/usePickupFromGps.ts': 'it waits for a first position (watch), and tells with noteNewFix',
  'src/hooks/useRiderLocationSharing.ts': 'it follows the rider for the driver of a ride, and tells with noteUnaskedFix',
};

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' || entry.name === 'node_modules' ? [] : sources(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

describe('who reads where the phone is', () => {
  it('is latestPosition.ts, and whoever is listed here with a reason', () => {
    const found = [join(ROOT, 'app'), join(ROOT, 'src')]
      .flatMap(sources)
      .filter((path) => READS.test(readFileSync(path, 'utf8')))
      .map((path) => relative(ROOT, path).split(sep).join('/'))
      .sort();
    expect(found).toEqual(Object.keys(READERS).sort());
  });
});
